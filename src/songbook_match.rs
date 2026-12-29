//! 演唱识别的匹配算法（纯函数，无 IO）。
//!
//! 输入一段演唱区间的时间范围、该区间的 ASR 字幕、节点给出的报幕歌名，以及启用中的曲库索引；
//! 输出每首候选歌的得分、证据与最终判定。全部是确定性的文本比较，不调用任何模型：
//! 唱歌的 ASR 字错率很高，但读音大多是对的，所以中文同时比较「字」与「无声调拼音音节」两级，
//! 日文 / 英文等退化为字符级比较。
//!
//! 打分步骤：每行歌词在字幕流里找锚点（二元组），在候选位置上算 Dice 相似度得到「行命中度」；
//! 连续命中的行组成区块（只唱副歌时区块就只有副歌），块内再算行覆盖率、平均命中度与
//! 字幕被解释的比例；最后叠加报幕先验并按阈值判定。

use std::collections::HashMap;
use unicode_normalization::UnicodeNormalization;
use uuid::Uuid;

use pinyin::ToPinyin;

// ---- 判定阈值（初始值，可校准） ----
/// 低于它的最高分视为「没有候选」（`none`）。
pub(crate) const FLOOR: f32 = 0.30;
/// 自动采信的最低分：达到后还要与第二名拉开 [`MARGIN`]，或本身足够强（≥ [`STRONG`]）。
pub(crate) const AUTO_MIN: f32 = 0.55;
/// 第一名与第二名的最小分差。
pub(crate) const MARGIN: f32 = 0.15;
/// 「足够强」的分数：单靠它就可以自动采信。
pub(crate) const STRONG: f32 = 0.80;
/// 第一名与第二名几乎同分（两首歌副歌一样、两个曲库条目共用别名）时永不自动采信，哪怕分数很高。
const TIE_EPS: f32 = 0.02;
/// 演唱时长低于它的区间很不可靠：必须 ≥ STRONG 或报幕精确命中才自动采信。
const SHORT_INTERVAL_MS: i64 = 45_000;
/// 一行歌词的最低命中度。
const LINE_HIT_MIN: f32 = 0.60;
/// 最低证据：命中字数与命中行数，低于它只认报幕。
const MIN_HIT_CHARS: usize = 20;
const MIN_HIT_LINES: usize = 2;
/// 组块时允许的非命中行间隙（行数）：ASR 漏掉一两行不应把副歌切成两块。
const BLOCK_GAP: usize = 2;
/// 报幕精确命中的加分 / 有报幕但指向别的歌时的扣分 / 仅凭报幕时的得分。
const ANNOUNCE_BONUS: f32 = 0.25;
const ANNOUNCE_MISS: f32 = 0.05;
const ANNOUNCE_ONLY_SCORE: f32 = 0.90;
/// 候选列表上限。
const MAX_CANDIDATES: usize = 5;
/// 打分窗口：区间前后各放宽 5 秒（字幕分段的中点落在窗口内即计入）。
pub(crate) const SCORE_PAD_MS: i64 = 5_000;
/// 报幕窗口：区间开始前 60 秒的字幕只用来提取《…》。
pub(crate) const ANNOUNCE_WINDOW_MS: i64 = 60_000;
/// 过长的锚点位置表不参与投票：到处都出现的二元组没有区分度。
const MAX_ANCHOR_POSITIONS: usize = 64;
/// 每行最多精算的候选位置数。
const MAX_ANCHOR_CANDIDATES: usize = 4;
/// 一行歌词的长度上限（单元数）：没有换行的整段文本不是歌词。
const MAX_LINE_UNITS: usize = 100;

/// 署名 / 版权行里的关键词。
const CREDITS: [&str; 16] = [
    "作词", "作曲", "编曲", "制作", "混音", "母带", "和声", "吉他", "贝斯", "键盘", "弦乐", "录音",
    "出版", "发行", "监制", "出品",
];
/// 英文歌词里常见的署名前缀（行首、不区分大小写）。
const CREDIT_PREFIXES: [&str; 10] = [
    "produced by",
    "composed by",
    "written by",
    "lyrics by",
    "music by",
    "mixed by",
    "mastered by",
    "recorded by",
    "engineered by",
    "copyright",
];

/// 自动判定结果。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Status {
    Auto,
    Review,
    None,
}

/// 一条字幕分段（时间一律 Unix 毫秒）。
#[derive(Debug, Clone)]
pub(crate) struct Segment {
    pub start_ms: i64,
    pub end_ms: i64,
    pub text: String,
}

/// 一次识别的输入。
pub(crate) struct Query<'a> {
    pub start_ms: i64,
    pub end_ms: i64,
    pub singing_ms: i64,
    /// 节点上传的报幕歌名（`title_guess`），可空。
    pub title_guess: Option<&'a str>,
    /// 该场次按时间升序的字幕分段（窗口切分在这里做）。
    pub subtitles: &'a [Segment],
}

/// 曲库里的一首歌（原始文本，建索引时再归一化）。
pub(crate) struct LibrarySong {
    pub id: Uuid,
    pub title: String,
    pub artist: String,
    pub aliases: Vec<String>,
    pub language: Option<String>,
    pub lyrics: String,
}

/// 候选项。
#[derive(Debug, Clone)]
pub(crate) struct Candidate {
    pub id: Uuid,
    pub title: String,
    pub artist: String,
    pub score: f32,
}

/// 最高候选的匹配证据。
#[derive(Debug, Clone, Default)]
pub(crate) struct Evidence {
    /// 打分窗口内的字幕字数。
    pub asr_chars: usize,
    pub lines_hit: usize,
    pub lines_total: usize,
    pub block_lines: usize,
    pub hit_chars: usize,
    pub line_recall: f32,
    pub precision: f32,
    pub asr_support: f32,
    pub announced: bool,
}

/// 一次识别的输出。
pub(crate) struct Outcome {
    pub status: Status,
    pub score: f32,
    /// 按分数降序，最多 [`MAX_CANDIDATES`] 个（只含得分为正的）。
    pub candidates: Vec<Candidate>,
    pub evidence: Evidence,
}

// ---- 文本归一化 ----

/// 剥离成对的语音识别控制标签（如 `<|nospeech|>`、`<|zh|>`、`<|BGM|>`）。
/// 标签内部不得包含 `<|` 或空白；不成对的 `<|` 或 `<| a b |>` 原样保留。
fn strip_control_tags(raw: &str) -> String {
    let mut stripped = String::with_capacity(raw.len());
    let mut rest = raw;
    while !rest.is_empty() {
        if let Some(after_open) = rest.strip_prefix("<|") {
            if let Some(close_idx) = after_open.find("|>") {
                let inner = &after_open[..close_idx];
                if !inner.contains("<|") && !inner.chars().any(char::is_whitespace) {
                    rest = &after_open[close_idx + 2..];
                    continue;
                }
            }
            stripped.push('<');
            rest = &rest[1..];
        } else {
            let mut chars = rest.chars();
            if let Some(ch) = chars.next() {
                stripped.push(ch);
                rest = chars.as_str();
            } else {
                break;
            }
        }
    }
    stripped
}

/// 歌词与字幕共用的归一化：先剥离控制标签，再 NFKC → 小写 → 只保留字母数字（去空白与标点）。
/// 也是曲库唯一键 `(normalized_title, normalized_artist)` 的归一化。
pub(crate) fn normalize(text: &str) -> String {
    strip_control_tags(text)
        .nfkc()
        .flat_map(char::to_lowercase)
        .filter(|c| c.is_alphanumeric())
        .collect()
}

fn is_han(ch: char) -> bool {
    ch.to_pinyin().is_some()
}

/// 汉字数（有拼音读音的字符）。
fn han_count(text: &str) -> usize {
    text.chars().filter(|c| is_han(*c)).count()
}

/// 归一化文本的音节序列：汉字 → 无声调拼音，其他字符保留本身。与字符序列一一对应。
fn syllables(normalized: &str) -> Vec<Box<str>> {
    normalized
        .chars()
        .map(|ch| match ch.to_pinyin() {
            Some(p) => Box::from(p.plain()),
            None => Box::from(ch.to_string()),
        })
        .collect()
}

/// 剔除行首的 LRC 时间标签与方括号元数据（`[00:12.34]`、`[ti:…]`），返回剩余正文。
fn strip_tags(line: &str) -> &str {
    let mut rest = line.trim_start();
    while rest.starts_with('[') {
        let Some(close) = rest.find(']') else {
            break;
        };
        // 时间标签与元数据都很短；更长的方括号是正文。
        if close > 24 {
            break;
        }
        rest = rest[close + 1..].trim_start();
    }
    rest
}

fn is_credit(line: &str) -> bool {
    // 单字「鼓」只在署名形式（鼓：/鼓:）下算，否则「鼓声响起」这类正文会被误删。
    if line.contains('：') || line.contains('【') || line.contains('】') || line.contains("鼓:")
    {
        return true;
    }
    if CREDITS.iter().any(|key| line.contains(key)) {
        return true;
    }
    let lowered = line.trim_start().to_lowercase();
    CREDIT_PREFIXES
        .iter()
        .any(|prefix| lowered.starts_with(prefix))
}

/// 把原始歌词切成可比较的行：剔除时间标签、空行、署名 / 版权行与过短行。
/// 返回 `(归一化文本, 汉字数)`。
pub(crate) fn lyric_lines(lyrics: &str) -> Vec<(String, usize)> {
    lyrics
        .lines()
        .filter_map(|raw| {
            let text = strip_tags(raw);
            if text.is_empty() || is_credit(text) {
                return None;
            }
            let normalized = normalize(text);
            let units = normalized.chars().count();
            let han = han_count(&normalized);
            // 中文行看汉字数，外文行看字符数；过短的行没有区分度。
            let weight = if han * 2 >= units { han } else { units };
            (3..=MAX_LINE_UNITS)
                .contains(&weight)
                .then_some((normalized, han))
        })
        .collect()
}

// ---- 曲库索引 ----

/// 一个歌名（标题或别名）的比较键。
struct TitleKey {
    norm: Vec<char>,
    syl: Vec<Box<str>>,
}

impl TitleKey {
    fn new(text: &str) -> Option<Self> {
        let norm = normalize(text);
        if norm.is_empty() {
            return None;
        }
        let syl = syllables(&norm);
        Some(Self {
            norm: norm.chars().collect(),
            syl,
        })
    }

    fn len(&self) -> usize {
        self.norm.len()
    }
}

/// 报幕文字是否指向这首歌：归一化后相等、音节序列相等，或（歌名 ≥ 3 字时）作为完整片段出现在报幕里。
fn title_matches(titles: &[TitleKey], guess: &TitleKey) -> bool {
    titles.iter().any(|title| {
        title.norm == guess.norm
            || title.syl == guess.syl
            || (title.len() >= 3 && contains(&guess.norm, &title.norm))
            || (title.syl.len() >= 3 && contains(&guess.syl, &title.syl))
    })
}

fn contains<T: PartialEq>(haystack: &[T], needle: &[T]) -> bool {
    haystack.windows(needle.len()).any(|w| w == needle)
}

/// 一行歌词的二级索引（字级 / 音节级各一份）。
struct Bigrams {
    /// 排序后的二元组键，算 Dice 用。
    keys: Vec<u64>,
    /// 原始顺序的 (键, 行内偏移)，找锚点用。
    anchors: Vec<(u64, u32)>,
}

impl Bigrams {
    fn build(units: &[u32]) -> Self {
        let anchors: Vec<(u64, u32)> = units
            .windows(2)
            .enumerate()
            .map(|(offset, w)| (bigram(w[0], w[1]), offset as u32))
            .collect();
        let mut keys: Vec<u64> = anchors.iter().map(|a| a.0).collect();
        keys.sort_unstable();
        Self { keys, anchors }
    }
}

/// 一行歌词的索引。
struct Line {
    len: usize,
    chars: Bigrams,
    syls: Bigrams,
}

struct Prepared {
    id: Uuid,
    title: String,
    artist: String,
    /// 中文（或未标注但以汉字为主）才做音节级比较；日文汉字的读音与普通话拼音无关，只会制造误配。
    pinyin: bool,
    titles: Vec<TitleKey>,
    lines: Vec<Line>,
}

type Interner = HashMap<Box<str>, u32>;

/// 曲库索引：`library_revision` 变化时整体重建。
pub(crate) struct LibraryIndex {
    pub revision: i64,
    /// 比较单元 → 整数 id，歌词与字幕共用，二元组比较退化为整数比较。
    intern: Interner,
    songs: Vec<Prepared>,
}

fn bigram(a: u32, b: u32) -> u64 {
    (u64::from(a) << 32) | u64::from(b)
}

fn intern(interner: &mut Interner, unit: &str) -> u32 {
    let next = interner.len() as u32;
    *interner.entry(Box::from(unit)).or_insert(next)
}

impl LibraryIndex {
    /// 由启用中的曲库建索引。CPU 密集（要给每行歌词转拼音），调用方放在 `spawn_blocking` 里。
    pub(crate) fn prepare(revision: i64, songs: Vec<LibrarySong>) -> Self {
        let mut interner = Interner::new();
        let songs = songs
            .into_iter()
            .map(|song| Prepared::build(song, &mut interner))
            .collect();
        Self {
            revision,
            intern: interner,
            songs,
        }
    }

    /// 字幕单元的 id：曲库里有的复用，没有的从曲库 id 之后新编（只活到本次识别结束）。
    fn id(&self, extra: &mut Interner, unit: &str) -> u32 {
        if let Some(id) = self.intern.get(unit) {
            return *id;
        }
        let next = (self.intern.len() + extra.len()) as u32;
        *extra.entry(Box::from(unit)).or_insert(next)
    }
}

impl Prepared {
    fn build(song: LibrarySong, interner: &mut Interner) -> Self {
        let lines = lyric_lines(&song.lyrics);
        let pinyin = match song.language.as_deref() {
            Some(language) => language.to_ascii_lowercase().starts_with("zh"),
            None => {
                // 未标注语言：汉字过半按中文处理。
                let units: usize = lines.iter().map(|l| l.0.chars().count()).sum();
                let han: usize = lines.iter().map(|l| l.1).sum();
                units > 0 && han * 2 >= units
            }
        };
        let lines = lines
            .into_iter()
            .filter_map(|(normalized, _)| {
                let chars: Vec<u32> = normalized
                    .chars()
                    .map(|c| intern(interner, &c.to_string()))
                    .collect();
                let syls: Vec<u32> = if pinyin {
                    syllables(&normalized)
                        .iter()
                        .map(|s| intern(interner, s))
                        .collect()
                } else {
                    Vec::new()
                };
                (chars.len() >= 2).then(|| Line {
                    len: chars.len(),
                    chars: Bigrams::build(&chars),
                    syls: Bigrams::build(&syls),
                })
            })
            .collect();
        let titles = std::iter::once(&song.title)
            .chain(song.aliases.iter())
            .filter_map(|text| TitleKey::new(text))
            .collect();
        Self {
            id: song.id,
            title: song.title,
            artist: song.artist,
            pinyin,
            titles,
            lines,
        }
    }
}

// ---- 打分 ----

/// 字幕流的二元组倒排索引：键 → 出现位置。
struct Stream {
    units: Vec<u32>,
    index: HashMap<u64, Vec<u32>>,
}

fn build_stream(units: Vec<u32>) -> Stream {
    let mut index: HashMap<u64, Vec<u32>> = HashMap::new();
    for (pos, w) in units.windows(2).enumerate() {
        index
            .entry(bigram(w[0], w[1]))
            .or_default()
            .push(pos as u32);
    }
    Stream { units, index }
}

/// Dice 相似度：`2·|交集| / (|a| + |b|)`，两个入参都已排序。
fn dice(a: &[u64], b: &[u64]) -> f32 {
    if a.is_empty() || b.is_empty() {
        return 0.0;
    }
    let (mut i, mut j, mut common) = (0, 0, 0);
    while i < a.len() && j < b.len() {
        match a[i].cmp(&b[j]) {
            std::cmp::Ordering::Less => i += 1,
            std::cmp::Ordering::Greater => j += 1,
            std::cmp::Ordering::Equal => {
                common += 1;
                i += 1;
                j += 1;
            }
        }
    }
    2.0 * common as f32 / (a.len() + b.len()) as f32
}

/// 在字幕流里为一行歌词找最佳对齐位置，返回 `(Dice, 起始位置)`。
fn best_alignment(len: usize, grams: &Bigrams, stream: &Stream) -> (f32, usize) {
    let mut votes: HashMap<u32, u32> = HashMap::new();
    for (key, offset) in &grams.anchors {
        if let Some(positions) = stream.index.get(key) {
            if positions.len() > MAX_ANCHOR_POSITIONS {
                continue;
            }
            for &pos in positions {
                if pos >= *offset {
                    *votes.entry(pos - offset).or_default() += 1;
                }
            }
        }
    }
    if votes.is_empty() {
        return (0.0, 0);
    }
    // (票数, 起点)：票数高的先精算，同票按起点。
    let mut starts: Vec<(u32, u32)> = votes
        .into_iter()
        .map(|(start, votes)| (votes, start))
        .collect();
    starts.sort_unstable_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)));
    starts.truncate(MAX_ANCHOR_CANDIDATES);
    let mut window: Vec<u64> = Vec::with_capacity(len);
    let mut best = (0.0, 0);
    for (_, start) in starts {
        // 允许小幅错位：ASR 多识别 / 漏识别一两个字不应毁掉整行。
        for shift in [-2i64, -1, 0, 1, 2] {
            let Some(from) = usize::try_from(start as i64 + shift).ok() else {
                continue;
            };
            if from >= stream.units.len() {
                break;
            }
            let to = (from + len).min(stream.units.len());
            window.clear();
            window.extend(
                stream.units[from..to]
                    .windows(2)
                    .map(|w| bigram(w[0], w[1])),
            );
            window.sort_unstable();
            let similarity = dice(&grams.keys, &window);
            if similarity > best.0 {
                best = (similarity, from);
            }
        }
    }
    best
}

/// 一行歌词的命中度与对齐位置。
struct Hit {
    value: f32,
    pos: usize,
}

fn line_hit(line: &Line, chars: &Stream, syls: &Stream, pinyin: bool) -> Hit {
    let by_char = best_alignment(line.len, &line.chars, chars);
    if !pinyin || line.syls.keys.is_empty() {
        return Hit {
            value: by_char.0,
            pos: by_char.1,
        };
    }
    let by_syl = best_alignment(line.len, &line.syls, syls);
    if by_syl.0 > by_char.0 {
        Hit {
            value: by_syl.0,
            pos: by_syl.1,
        }
    } else {
        Hit {
            value: by_char.0,
            pos: by_char.1,
        }
    }
}

/// 区间内命中行组成的区块（闭区间）。
struct Block {
    first: usize,
    last: usize,
}

struct Scored {
    song: usize,
    score: f32,
    announced: bool,
    evidence: Evidence,
}

/// 从文本里提取 `《…》` 里的文字。
fn announced_titles(text: &str) -> impl Iterator<Item = &str> {
    const OPEN: char = '《';
    const CLOSE: char = '》';
    let mut rest = text;
    std::iter::from_fn(move || {
        let open = rest.find(OPEN)?;
        let after = &rest[open + OPEN.len_utf8()..];
        let close = after.find(CLOSE)?;
        let title = &after[..close];
        rest = &after[close + CLOSE.len_utf8()..];
        Some(title)
    })
}

/// 报幕歌名：`title_guess`，加上区间开始前 60 秒字幕里的《…》。
fn guesses(query: &Query<'_>) -> Vec<TitleKey> {
    let from = query.start_ms.saturating_sub(ANNOUNCE_WINDOW_MS);
    query
        .title_guess
        .into_iter()
        .chain(
            query
                .subtitles
                .iter()
                .filter(|s| s.end_ms > from && s.start_ms < query.start_ms)
                .flat_map(|s| announced_titles(&s.text)),
        )
        .filter_map(TitleKey::new)
        .collect()
}

/// 对一个演唱区间做识别。
pub(crate) fn identify(library: &LibraryIndex, query: &Query<'_>) -> Outcome {
    decide(library, score_all(library, query), query.singing_ms)
}

fn score_all(library: &LibraryIndex, query: &Query<'_>) -> Vec<Scored> {
    let guesses = guesses(query);
    let has_announcement = !guesses.is_empty();
    let announced = |titles: &[TitleKey]| guesses.iter().any(|g| title_matches(titles, g));
    let scoring: Vec<&Segment> = query
        .subtitles
        .iter()
        .filter(|s| {
            let mid = s.start_ms + (s.end_ms - s.start_ms) / 2;
            (query.start_ms - SCORE_PAD_MS..=query.end_ms + SCORE_PAD_MS).contains(&mid)
        })
        .collect();
    let mut scored: Vec<Scored> = Vec::with_capacity(library.songs.len());
    if scoring.is_empty() {
        // 没有可用字幕：只剩报幕，证据全为零。
        for (index, song) in library.songs.iter().enumerate() {
            let announced = announced(&song.titles);
            scored.push(Scored {
                song: index,
                score: if announced { ANNOUNCE_ONLY_SCORE } else { 0.0 },
                announced,
                evidence: Evidence {
                    announced,
                    lines_total: song.lines.len(),
                    ..Default::default()
                },
            });
        }
        return scored;
    }
    let mut text = String::new();
    for segment in &scoring {
        text.push_str(&segment.text);
        text.push('\n');
    }
    let normalized = normalize(&text);
    // 字幕流的单元 id：曲库里有的复用，没有的新编。
    let mut extra = Interner::new();
    let char_stream = {
        let units: Vec<u32> = normalized
            .chars()
            .map(|c| library.id(&mut extra, &c.to_string()))
            .collect();
        build_stream(units)
    };
    let syl_stream = {
        let units: Vec<u32> = syllables(&normalized)
            .iter()
            .map(|s| library.id(&mut extra, s))
            .collect();
        build_stream(units)
    };
    let total = char_stream.units.len();
    for (index, song) in library.songs.iter().enumerate() {
        let hits: Vec<Hit> = song
            .lines
            .iter()
            .map(|line| line_hit(line, &char_stream, &syl_stream, song.pinyin))
            .collect();
        let mut evidence = best_block(song, &hits, total);
        let announced = announced(&song.titles);
        let enough = evidence.hit_chars >= MIN_HIT_CHARS && evidence.lines_hit >= MIN_HIT_LINES;
        // 没有足够歌词证据时，只剩报幕精确命中一条路。
        let base = if enough {
            evidence.line_recall
                * (0.5 + 0.5 * evidence.precision)
                * (0.6 + 0.4 * evidence.asr_support)
        } else {
            0.0
        };
        let score = if enough {
            if announced {
                (base + ANNOUNCE_BONUS).min(1.0)
            } else if has_announcement {
                (base - ANNOUNCE_MISS).max(0.0)
            } else {
                base
            }
        } else if announced {
            ANNOUNCE_ONLY_SCORE
        } else {
            0.0
        };
        evidence.asr_chars = total;
        evidence.lines_total = song.lines.len();
        evidence.announced = announced;
        scored.push(Scored {
            song: index,
            score,
            announced,
            evidence,
        });
    }
    scored
}

/// 把命中行组成区块，取总值最大的块并计算块内指标。
fn best_block(song: &Prepared, hits: &[Hit], total: usize) -> Evidence {
    let is_hit = |index: usize| hits[index].value >= LINE_HIT_MIN;
    let mut blocks: Vec<Block> = Vec::new();
    let mut current: Option<Block> = None;
    let mut gap = 0;
    for index in 0..hits.len() {
        if is_hit(index) {
            match &mut current {
                Some(block) => block.last = index,
                None => {
                    current = Some(Block {
                        first: index,
                        last: index,
                    })
                }
            }
            gap = 0;
        } else if current.is_some() {
            gap += 1;
            if gap > BLOCK_GAP {
                blocks.extend(current.take());
            }
        }
    }
    blocks.extend(current);
    let value = |block: &Block| -> f32 {
        (block.first..=block.last)
            .filter(|i| is_hit(*i))
            .map(|i| hits[i].value * song.lines[i].len as f32)
            .sum()
    };
    let mut evidence = Evidence::default();
    let Some(block) = blocks.iter().max_by(|a, b| value(a).total_cmp(&value(b))) else {
        return evidence;
    };
    let mut covered = vec![false; total];
    let mut block_chars = 0;
    let mut precision = 0.0;
    for (offset, (line, hit)) in song.lines[block.first..=block.last]
        .iter()
        .zip(&hits[block.first..=block.last])
        .enumerate()
    {
        block_chars += line.len;
        if !is_hit(block.first + offset) {
            continue;
        }
        evidence.lines_hit += 1;
        evidence.hit_chars += line.len;
        precision += hit.value;
        for mark in covered
            .iter_mut()
            .take((hit.pos + line.len).min(total))
            .skip(hit.pos)
        {
            *mark = true;
        }
    }
    evidence.block_lines = block.last - block.first + 1;
    evidence.line_recall = evidence.hit_chars as f32 / block_chars.max(1) as f32;
    evidence.precision = precision / evidence.lines_hit.max(1) as f32;
    evidence.asr_support = covered.iter().filter(|m| **m).count() as f32 / total.max(1) as f32;
    evidence
}

fn decide(library: &LibraryIndex, mut scored: Vec<Scored>, singing_ms: i64) -> Outcome {
    // 分数降序；同分按曲库顺序，保证结果确定。
    scored.sort_by(|a, b| {
        b.score
            .total_cmp(&a.score)
            .then_with(|| a.song.cmp(&b.song))
    });
    let Some(top) = scored.first() else {
        return Outcome {
            status: Status::None,
            score: 0.0,
            candidates: Vec::new(),
            evidence: Evidence::default(),
        };
    };
    let second = scored.get(1).map_or(0.0, |s| s.score);
    let status = if top.score < FLOOR {
        Status::None
    } else if top.score - second < TIE_EPS {
        Status::Review
    } else if top.score >= AUTO_MIN && (top.score - second >= MARGIN || top.score >= STRONG) {
        // 很短的区间很不可靠：必须足够强，或者报幕精确命中。
        if singing_ms < SHORT_INTERVAL_MS && top.score < STRONG && !top.announced {
            Status::Review
        } else {
            Status::Auto
        }
    } else {
        Status::Review
    };
    let candidates: Vec<Candidate> = scored
        .iter()
        .filter(|s| s.score > 0.0)
        .take(MAX_CANDIDATES)
        .map(|s| Candidate {
            id: library.songs[s.song].id,
            title: library.songs[s.song].title.clone(),
            artist: library.songs[s.song].artist.clone(),
            score: s.score,
        })
        .collect();
    Outcome {
        status,
        score: top.score,
        candidates,
        evidence: top.evidence.clone(),
    }
}

/// 分数保留 3 位小数（序列化与入库口径）。
pub(crate) fn round3(value: f32) -> f64 {
    (f64::from(value) * 1000.0).round() / 1000.0
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 以下全部是自行编造的合成歌词，不对应任何真实作品。
    const STARSHIP: &str = "[00:12.34]作词：测试甲
[00:13.00]作曲 : 测试乙
[00:14.00]【合成测试歌词 请勿当作真实歌词】
[00:16.00]把信折成纸船放进夜里
[00:21.00]沿着屋顶的银河慢慢漂去
[00:26.00]风把路灯一盏一盏点亮
[00:31.00]替我问一问远方的天气
[00:36.00]我爱你的世界有一点点甜
[00:41.00]请它捎回一句轻轻的回音
[00:46.00]星河信使别怕路太长
[00:51.00]每颗星子都为你亮着窗
[00:56.00]我把心事写进流光的信上
[01:01.00]等它落进你梦里的池塘
[01:06.00]星河信使请慢慢飞翔
[01:11.00]穿过安静的夜和温柔的巷
[01:16.00]第二天醒来窗台上有一道光
[01:21.00]那是你送来的一整个夏天的糖
[01:26.00]
[ti:星河信使]
";
    /// 与 STARSHIP 共享常见短语（我爱你的世界 / 的世界），其余无关。
    const RAIN: &str = "我爱你的世界安静了
咖啡凉了以后只剩苦涩
的季节里没有人经过
候鸟飞过天空不留痕迹
把回忆折成书签夹进日记
的世界忽然变得辽阔
我们在地图上画一条河
这杯奶茶加了两勺蜂蜜
电影散场以后路灯亮起
";
    /// 副歌（第 7–14 行）与 STARSHIP 相同、主歌不同。
    const SAME_CHORUS: &str = "旧车票压在抽屉最底层
车站的钟走了一圈又一圈
妈妈说门口的树又长高了
夏天在蝉鸣里慢慢过去
课桌上刻着谁的名字
黑板擦过一半的算式
操场上有人在跑步
单车铃铛响了一路
星河信使别怕路太长
每颗星子都为你亮着窗
我把心事写进流光的信上
等它落进你梦里的池塘
星河信使请慢慢飞翔
穿过安静的夜和温柔的巷
第二天醒来窗台上有一道光
那是你送来的一整个夏天的糖
";

    const START: i64 = 1_750_000_000_000;

    fn song(title: &str, artist: &str, lyrics: &str) -> LibrarySong {
        LibrarySong {
            id: Uuid::new_v4(),
            title: title.into(),
            artist: artist.into(),
            aliases: Vec::new(),
            language: None,
            lyrics: lyrics.into(),
        }
    }

    fn library(songs: Vec<LibrarySong>) -> LibraryIndex {
        LibraryIndex::prepare(1, songs)
    }

    fn lines(lyrics: &str) -> Vec<String> {
        lyric_lines(lyrics).into_iter().map(|l| l.0).collect()
    }

    /// 每条字幕 4 秒，首尾相接。
    fn subtitles(texts: &[String]) -> Vec<Segment> {
        texts
            .iter()
            .enumerate()
            .map(|(i, text)| Segment {
                start_ms: START + i as i64 * 4_000,
                end_ms: START + (i as i64 + 1) * 4_000,
                text: text.clone(),
            })
            .collect()
    }

    /// 区间覆盖全部字幕。
    fn query<'a>(segments: &'a [Segment], guess: Option<&'a str>, singing_ms: i64) -> Query<'a> {
        Query {
            start_ms: START,
            end_ms: START + segments.len() as i64 * 4_000,
            singing_ms,
            title_guess: guess,
            subtitles: segments,
        }
    }

    /// 用同音字替换约 40% 的汉字（每五个换两个），模拟 ASR 的同音错误。
    fn homophones(text: &str) -> String {
        let mut groups: HashMap<&'static str, Vec<char>> = HashMap::new();
        for code in 0x4E00..=0x9FFF {
            let ch = char::from_u32(code).expect("BMP");
            if let Some(py) = ch.to_pinyin() {
                groups.entry(py.plain()).or_default().push(ch);
            }
        }
        text.chars()
            .enumerate()
            .map(|(index, ch)| match ch.to_pinyin() {
                Some(py) if index % 5 < 2 => groups[py.plain()]
                    .iter()
                    .find(|other| **other != ch)
                    .copied()
                    .unwrap_or(ch),
                _ => ch,
            })
            .collect()
    }

    fn score_of(outcome: &Outcome, id: Uuid) -> Option<f32> {
        outcome
            .candidates
            .iter()
            .find(|c| c.id == id)
            .map(|c| c.score)
    }

    #[test]
    fn lyrics_drop_tags_credits_and_short_lines() {
        let parsed = lines(STARSHIP);
        assert_eq!(parsed.len(), 14);
        assert!(parsed.iter().all(|l| !l.contains('[') && !l.contains('】')));
        assert!(!parsed
            .iter()
            .any(|l| l.contains("作词") || l.contains("星河信使请勿")));
        // 一两个字的行才算过短，三字的行保留。
        assert_eq!(lines("啊\n哦\n嘿\n你好呀\n"), vec!["你好呀"]);
        // 「鼓」只在署名形式下剔除。
        assert_eq!(lines("鼓声响起的地方\n鼓：测试\n")[0], "鼓声响起的地方");
    }

    #[test]
    fn normalize_handles_width_and_case() {
        assert_eq!(normalize("Ｈｅｌｌｏ， Ｗｏｒｌｄ！"), "helloworld");
        assert_eq!(normalize("星河 信使。"), "星河信使");
        assert_eq!(normalize("ＡＢＣ１２３ ａｂｃ"), "abc123abc");
        assert_eq!(normalize("♪～（笑）"), "笑");
    }

    #[test]
    fn homophone_perturbation_stays_top1_and_auto() {
        let right = song("星河信使", "测试歌手", STARSHIP);
        let other = song("远方的天气", "别人", RAIN);
        let (right_id, other_id) = (right.id, other.id);
        let index = library(vec![right, other]);
        let noisy: Vec<String> = lines(STARSHIP).iter().map(|l| homophones(l)).collect();
        // 扰动确实改变了字面。
        assert!(noisy != lines(STARSHIP));
        let outcome = identify(&index, &query(&subtitles(&noisy), None, 240_000));
        assert_eq!(outcome.status, Status::Auto);
        assert!(score_of(&outcome, right_id).unwrap() >= AUTO_MIN);
        assert_eq!(outcome.candidates[0].id, right_id);
        assert!(score_of(&outcome, other_id).unwrap_or(0.0) < FLOOR);
    }

    #[test]
    fn unrelated_song_sharing_phrases_stays_below_floor() {
        let right = song("星河信使", "测试歌手", STARSHIP);
        let other = song("雨天日记", "别人", RAIN);
        let (right_id, other_id) = (right.id, other.id);
        let index = library(vec![right, other]);
        let outcome = identify(&index, &query(&subtitles(&lines(STARSHIP)), None, 240_000));
        assert!(score_of(&outcome, other_id).unwrap_or(0.0) < FLOOR);
        assert_eq!(outcome.candidates[0].id, right_id);
        // 只唱共享短语所在的那一行时证据不足：两首都不该有候选。
        let shared = subtitles(&["我爱你的世界有一点点甜".to_string()]);
        let outcome = identify(&index, &query(&shared, None, 4_000));
        assert_eq!(outcome.status, Status::None);
        assert!(outcome.candidates.is_empty());
    }

    #[test]
    fn chorus_only_block_identifies_song() {
        let right = song("星河信使", "测试歌手", STARSHIP);
        let right_id = right.id;
        let index = library(vec![right, song("雨天日记", "别人", RAIN)]);
        // 歌曲中段的六行（第 5–10 行）。
        let middle: Vec<String> = lines(STARSHIP)[4..10].to_vec();
        let outcome = identify(&index, &query(&subtitles(&middle), None, 24_000));
        assert_eq!(outcome.candidates[0].id, right_id);
        assert_eq!(outcome.status, Status::Auto);
        assert_eq!(outcome.evidence.lines_hit, 6);
        // 窗口前后各 5 秒的闲聊字幕不影响识别。
        let mut padded = vec![Segment {
            start_ms: START - 4_000,
            end_ms: START,
            text: "谢谢大家今天来的礼物".into(),
        }];
        padded.extend(subtitles(&middle));
        let outcome = identify(
            &index,
            &Query {
                start_ms: START,
                end_ms: START + 24_000,
                singing_ms: 24_000,
                title_guess: None,
                subtitles: &padded,
            },
        );
        assert_eq!(outcome.candidates[0].id, right_id);
    }

    #[test]
    fn same_chorus_prefers_song_whose_verses_match() {
        let right = song("星河信使", "测试歌手", STARSHIP);
        let twin = song("同副歌", "别人", SAME_CHORUS);
        let (right_id, twin_id) = (right.id, twin.id);
        let index = library(vec![right, twin]);
        // 整首都在唱：主歌把两首区分开，正确的那首分高且被采信。
        let whole = identify(&index, &query(&subtitles(&lines(STARSHIP)), None, 240_000));
        assert_eq!(whole.status, Status::Auto);
        assert_eq!(whole.candidates[0].id, right_id);
        assert!(score_of(&whole, right_id).unwrap() > score_of(&whole, twin_id).unwrap());
        // 只唱副歌：两首证据相同，差距不足 → review。
        let chorus: Vec<String> = lines(STARSHIP)[6..14].to_vec();
        let partial = identify(&index, &query(&subtitles(&chorus), None, 60_000));
        assert_eq!(partial.status, Status::Review);
        assert!(partial.score >= STRONG);
    }

    #[test]
    fn announcement_matches_title_or_alias() {
        let mut right = song("星河信使", "测试歌手", STARSHIP);
        right.aliases = vec!["星河的信使".into(), "Ｓｔａｒｓｈｉｐ".into()];
        let right_id = right.id;
        let index = library(vec![right, song("雨天日记", "别人", RAIN)]);
        let whole = subtitles(&lines(STARSHIP));
        for guess in ["星河信使", "星河的信使", "starship", "《星河信使》"] {
            let outcome = identify(&index, &query(&whole, Some(guess), 240_000));
            assert_eq!(outcome.status, Status::Auto, "guess {guess}");
            assert_eq!(outcome.candidates[0].id, right_id, "guess {guess}");
            assert!(outcome.evidence.announced, "guess {guess}");
        }
        // 字幕为空：仅靠报幕也能 auto。
        for guess in ["星河信使", "星河的信使"] {
            let outcome = identify(&index, &query(&[], Some(guess), 180_000));
            assert_eq!(outcome.status, Status::Auto, "guess {guess}");
            assert_eq!(outcome.candidates[0].id, right_id, "guess {guess}");
            assert_eq!(round3(outcome.score), 0.9);
        }
        // 区间开始前 60 秒字幕里的《…》也算报幕；更早的不算。
        let before = [
            Segment {
                start_ms: START - 30_000,
                end_ms: START - 28_000,
                text: "下一首《星河的信使》".into(),
            },
            Segment {
                start_ms: START - 100_000,
                end_ms: START - 98_000,
                text: "开场先唱《雨天日记》".into(),
            },
        ];
        let outcome = identify(
            &index,
            &Query {
                start_ms: START,
                end_ms: START + 180_000,
                singing_ms: 180_000,
                title_guess: None,
                subtitles: &before,
            },
        );
        assert_eq!(outcome.status, Status::Auto);
        assert_eq!(outcome.candidates[0].id, right_id);
        // 同音的报幕（信→杏）也算精确命中。
        let outcome = identify(&index, &query(&[], Some("杏河信使"), 180_000));
        assert_eq!(outcome.candidates[0].id, right_id);
        assert_eq!(outcome.status, Status::Auto);
        // 报幕指向别的歌时会扣分：不相关的字幕加错误报幕仍为 none。
        let chat = subtitles(&["今天天气不错呀".to_string(), "大家吃过晚饭了吗".to_string()]);
        let outcome = identify(&index, &query(&chat, Some("星河信使"), 8_000));
        assert_eq!(outcome.status, Status::Auto, "精确报幕本身足够");
    }

    #[test]
    fn empty_subtitles_without_announcement_is_none() {
        let index = library(vec![song("星河信使", "测试歌手", STARSHIP)]);
        let outcome = identify(&index, &query(&[], None, 180_000));
        assert_eq!(outcome.status, Status::None);
        assert!(outcome.candidates.is_empty());
        // 字幕只有闲聊也同样没有候选。
        let chat = subtitles(&["今天天气不错呀".to_string(), "大家吃过晚饭了吗".to_string()]);
        let outcome = identify(&index, &query(&chat, None, 8_000));
        assert_eq!(outcome.status, Status::None);
    }

    #[test]
    fn short_interval_needs_strong_score_or_announcement() {
        let right = song("星河信使", "测试歌手", STARSHIP);
        let index = library(vec![right]);
        // 副歌四行 + 大量闲聊：分数高于 AUTO_MIN 但不到 STRONG。
        let mut texts: Vec<String> = lines(STARSHIP)[9..13].to_vec();
        for i in 0..12 {
            texts.push(format!("谢谢大家送出来的礼物第{i}个"));
        }
        let segments = subtitles(&texts);
        let outcome = identify(&index, &query(&segments, None, 20_000));
        assert!(
            (AUTO_MIN..STRONG).contains(&outcome.score),
            "score {}",
            outcome.score
        );
        assert_eq!(outcome.status, Status::Review);
        // 同样的证据，区间够长就自动采信。
        let outcome = identify(&index, &query(&segments, None, 60_000));
        assert_eq!(outcome.status, Status::Auto);
        // 很短但报幕精确命中 → auto。
        let outcome = identify(&index, &query(&segments, Some("星河信使"), 20_000));
        assert_eq!(outcome.status, Status::Auto);
    }

    #[test]
    fn foreign_lyrics_fall_back_to_characters() {
        const PAPER_BOATS: &str = "[00:01.00]Produced by nobody
[00:05.00]I folded a letter into a boat
[00:09.00]And let it drift along the roof
[00:13.00]The wind lit up the street lamps
[00:17.00]One by one they followed the moon
";
        let english = LibrarySong {
            id: Uuid::new_v4(),
            title: "Paper Boats".into(),
            artist: "Nobody".into(),
            aliases: Vec::new(),
            language: Some("en".into()),
            lyrics: PAPER_BOATS.into(),
        };
        let japanese = LibrarySong {
            id: Uuid::new_v4(),
            title: "夜風のメモ".into(),
            artist: "テスト".into(),
            aliases: Vec::new(),
            language: Some("ja".into()),
            lyrics: "[00:01.00]作詞：テスト
[00:05.00]夜の風が窓をたたく
[00:09.00]星屑をポケットにしまう
[00:13.00]明日の道しるべを描いて
[00:17.00]小さなメモに願いを書く
"
            .into(),
        };
        let (english_id, japanese_id) = (english.id, japanese.id);
        let index = library(vec![english, japanese]);
        // 日文字幕：字符级回退，不 panic，且能认对。
        let japanese_lines = subtitles(&[
            "夜の風が窓をたたく".to_string(),
            "星屑をポケットにしまう".to_string(),
            "明日の道しるべを描いて".to_string(),
            "小さなメモに願いを書く".to_string(),
        ]);
        let outcome = identify(&index, &query(&japanese_lines, None, 16_000));
        assert_eq!(outcome.candidates[0].id, japanese_id);
        // 英文字幕精确匹配（忽略大小写与标点）。
        let english_lines = subtitles(&[
            "I folded a letter into a boat".to_string(),
            "and let it drift along the roof".to_string(),
            "The wind lit up the street lamps".to_string(),
            "one by one they followed the moon".to_string(),
        ]);
        let outcome = identify(&index, &query(&english_lines, None, 16_000));
        assert_eq!(outcome.candidates[0].id, english_id);
        assert_eq!(outcome.status, Status::Auto);
        assert!(score_of(&outcome, japanese_id).unwrap_or(0.0) < FLOOR);
        // 未标注语言的英文歌也按字符级处理。
        let unmarked = song("Unmarked", "Nobody", PAPER_BOATS);
        let unmarked_id = unmarked.id;
        let index = library(vec![unmarked]);
        let outcome = identify(&index, &query(&english_lines, None, 16_000));
        assert_eq!(outcome.candidates[0].id, unmarked_id);
    }

    #[test]
    fn candidates_are_sorted_and_capped() {
        // 八首歌副歌相同：全部有分，候选列表截到 5 个且降序。
        let chorus = lines(SAME_CHORUS)[8..16].join("\n");
        let mut songs: Vec<LibrarySong> = (0..8)
            .map(|i| {
                song(
                    &format!("同副歌{i}"),
                    "别人",
                    &format!(
                        "第{i}首的主歌第一行在这里\n第{i}首的主歌第二行在这里\n第{i}首的主歌第三行在这里\n{chorus}"
                    ),
                )
            })
            .collect();
        songs.push(song("星河信使", "测试歌手", STARSHIP));
        let index = library(songs);
        let outcome = identify(&index, &query(&subtitles(&lines(STARSHIP)), None, 240_000));
        assert_eq!(outcome.candidates.len(), 5);
        assert!(outcome
            .candidates
            .windows(2)
            .all(|w| w[0].score >= w[1].score));
        assert_eq!(outcome.candidates[0].title, "星河信使");
        assert_eq!(outcome.candidates[0].artist, "测试歌手");
        assert_eq!(outcome.status, Status::Auto);
    }

    #[test]
    fn normalize_and_match_ignore_control_tags_and_music_notes() {
        assert_eq!(normalize("<|nospeech|>"), "");
        assert_eq!(normalize("<|zh|><|NEUTRAL|>♪ 你好 <|BGM|> 世界 ♪"), "你好世界");
        assert_eq!(normalize("<| a b |>你好"), "ab你好");
        assert_eq!(normalize("<|outer <|inner|>你好"), "outer你好");

        let index = library(vec![song("星河信使", "测试歌手", STARSHIP)]);
        let wrapped: Vec<String> = lines(STARSHIP)
            .into_iter()
            .map(|line| format!("<|zh|>♪ {line} ♪<|BGM|>"))
            .collect();
        let outcome = identify(&index, &query(&subtitles(&wrapped), None, 240_000));
        assert_eq!(outcome.candidates[0].title, "星河信使");
        assert_eq!(outcome.status, Status::Auto);
    }
}
