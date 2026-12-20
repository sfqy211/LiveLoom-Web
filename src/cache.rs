//! 首页统计。命中时只读 Redis，录制期间合并批次后在后台刷新。
//! 撤回和恢复立即失效，避免后台任务将变更前的快照重新写回。

use crate::{
    query::{load_overview, OverviewResponse},
    ApiError, Archive,
};
use redis::aio::{ConnectionManager, ConnectionManagerConfig};
use redis::AsyncCommands;
use std::{sync::Arc, time::Duration};
use tokio::sync::{mpsc, Mutex};
use uuid::Uuid;

const RANGES: [&str; 3] = ["24h", "7d", "30d"];
// Redis 暂时失联导致刷新通知丢失时，限制旧快照的寿命。
const TTL_SECS: u64 = 60;
type OverviewResult = (OverviewResponse, &'static str);

pub(crate) struct Cache {
    conn: Option<ConnectionManager>,
    prefix: String,
    // 三种跨度独立排队，同一进程的并发冷请求共用一次计算。
    locks: [Mutex<()>; RANGES.len()],
    refresh: mpsc::Sender<()>,
}

impl Cache {
    pub(crate) async fn connect(
        url: Option<&str>,
        namespace: String,
    ) -> anyhow::Result<(Self, mpsc::Receiver<()>)> {
        let (refresh, updates) = mpsc::channel(1);
        let mut cache = Self {
            conn: None,
            prefix: format!("liveloom:overview:{namespace}"),
            locks: std::array::from_fn(|_| Mutex::new(())),
            refresh,
        };
        if let Some(url) = url.map(str::trim).filter(|url| !url.is_empty()) {
            let client = redis::Client::open(url)
                .map_err(|_| anyhow::anyhow!("invalid LIVELOOM_REDIS_URL"))?;
            let config = ConnectionManagerConfig::new()
                .set_connection_timeout(Some(Duration::from_millis(100)))
                .set_response_timeout(Some(Duration::from_millis(100)))
                .set_number_of_retries(0);
            let mut conn = ConnectionManager::new_lazy_with_config(client, config)?;
            match redis::cmd("PING").query_async::<String>(&mut conn).await {
                Ok(_) => eprintln!("Redis overview cache ready"),
                Err(error) => {
                    eprintln!("Redis unavailable, using PostgreSQL until reconnect: {error}")
                }
            }
            cache.conn = Some(conn);
        } else {
            eprintln!("Redis overview cache disabled");
        }
        Ok((cache, updates))
    }

    pub(crate) fn changed(&self) {
        // 队列容量为一，持续上传也只积累一次待刷新操作。
        let _ = self.refresh.try_send(());
    }

    fn key(&self, range: &str) -> String {
        format!("{}:{range}", self.prefix)
    }

    async fn read(&self, key: &str) -> redis::RedisResult<Option<OverviewResponse>> {
        let Some(mut conn) = self.conn.clone() else {
            return Ok(None);
        };
        let data: Option<Vec<u8>> = conn.get(key).await?;
        Ok(data.and_then(|bytes| serde_json::from_slice(&bytes).ok()))
    }

    async fn store(&self, key: &str, version: &str, data: Vec<u8>) -> redis::RedisResult<bool> {
        let Some(mut conn) = self.conn.clone() else {
            return Ok(false);
        };
        // 撤回、恢复会更换版本号。其他实例的旧查询也不能覆盖新结果。
        redis::cmd("EVAL")
            .arg(
                "if (redis.call('GET', KEYS[1]) or '') ~= ARGV[1] then return 0 end
                  redis.call('SETEX', KEYS[2], ARGV[2], ARGV[3])
                  return 1",
            )
            .arg(2)
            .arg(self.key("version"))
            .arg(key)
            .arg(version)
            .arg(TTL_SECS)
            .arg(data)
            .query_async(&mut conn)
            .await
    }

    pub(crate) async fn invalidate(&self) {
        let Some(mut conn) = self.conn.clone() else {
            return;
        };
        let keys = RANGES.map(|range| self.key(range));
        let result: redis::RedisResult<()> = redis::pipe()
            .atomic()
            .cmd("SET")
            .arg(self.key("version"))
            .arg(Uuid::new_v4().to_string())
            .ignore()
            .cmd("DEL")
            .arg(&keys)
            .ignore()
            .query_async(&mut conn)
            .await;
        if let Err(error) = result {
            eprintln!("overview invalidation failed: {error}");
        }
    }
}

impl Archive {
    pub(crate) fn start_overview_refresh(self: &Arc<Self>, mut updates: mpsc::Receiver<()>) {
        if self.cache.conn.is_none() {
            return;
        }
        let archive = Arc::downgrade(self);
        tokio::spawn(async move {
            // 首次启动预热默认跨度。之后仅在收到新批次时更新。
            loop {
                {
                    let Some(state) = archive.upgrade() else {
                        return;
                    };
                    for range in RANGES {
                        if let Err(error) = state.refresh_overview(range, true).await {
                            eprintln!("overview refresh failed ({range}): {}", error.1);
                        }
                    }
                }
                if updates.recv().await.is_none() {
                    return;
                }
                tokio::time::sleep(Duration::from_secs(1)).await;
                let _ = updates.try_recv();
            }
        });
    }

    pub(crate) async fn overview(&self, range: &str) -> Result<OverviewResult, ApiError> {
        match self.cache.read(&self.cache.key(range)).await {
            Ok(Some(data)) => return Ok((data, "HIT")),
            Ok(None) if self.cache.conn.is_some() => {
                if let Some(result) = self.refresh_overview(range, false).await? {
                    return Ok(result);
                }
            }
            _ => {}
        }
        Ok((load_overview(self, range).await?, "BYPASS"))
    }

    async fn refresh_overview(
        &self,
        range: &str,
        background: bool,
    ) -> Result<Option<OverviewResult>, ApiError> {
        let cache = &self.cache;
        let index = RANGES
            .iter()
            .position(|label| *label == range)
            .expect("validated range");
        let _guard = cache.locks[index].lock().await;
        let key = cache.key(range);
        match cache.read(&key).await {
            Ok(Some(data)) if !background => return Ok(Some((data, "HIT"))),
            Ok(None) if background && range != "24h" => return Ok(None),
            Err(_) => return Ok(None),
            _ => {}
        }
        let Some(mut conn) = cache.conn.clone() else {
            return Ok(None);
        };
        let version_key = cache.key("version");
        let Ok(version) = conn.get::<_, Option<String>>(&version_key).await else {
            return Ok(None);
        };
        let data = load_overview(self, range).await?;
        let bytes = serde_json::to_vec(&data)?;
        let source = match cache.store(&key, &version.unwrap_or_default(), bytes).await {
            Ok(true) => "MISS",
            Ok(false) => "BYPASS",
            Err(error) => {
                eprintln!("overview cache write failed: {error}");
                "BYPASS"
            }
        };
        Ok(Some((data, source)))
    }
}
