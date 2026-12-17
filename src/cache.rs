//! 首页统计的 Redis 缓存。
//!
//! `/api/v1/overview` 的累计数字要扫描整张 `ll_events`（上千万行），
//! 即使走覆盖索引也要秒级。这些数字只在新批次入库、撤回或恢复场次时变化，
//! 所以放进 Redis：命中时几毫秒返回，写入路径上主动失效。
//!
//! Redis 是可选依赖：`LIVELOOM_REDIS_URL` 为空或启动时连不上，缓存层退化成
//! 永远 miss 的旁路——请求照常查数据库，只是慢一点，不会让整个站点不可用。

use redis::aio::{ConnectionManager, ConnectionManagerConfig};
use redis::AsyncCommands;
use serde::de::DeserializeOwned;
use serde::Serialize;
use std::time::Duration;

/// 缓存的存活时间。数据变更会主动失效，TTL 是兜底：
/// 即使某次失效没打中，最迟这么久之后也会读到新数字。
const CACHE_TTL_SECS: u64 = 600;

/// 首页统计的三个跨度各缓存一份。
const OVERVIEW_KEY_PREFIX: &str = "liveloom:overview:";
const OVERVIEW_RANGES: [&str; 3] = ["24h", "7d", "30d"];

pub(crate) struct Cache {
    conn: Option<ConnectionManager>,
}

impl Cache {
    /// 不启用缓存（没有配置 Redis，或启动时连不上）。
    pub(crate) fn disabled() -> Self {
        Self { conn: None }
    }

    /// 尝试连接 Redis。连不上只打一行日志，然后退回禁用状态。
    pub(crate) async fn connect(url: Option<&str>) -> Self {
        let Some(url) = url.map(str::trim).filter(|value| !value.is_empty()) else {
            return Self::disabled();
        };
        let client = match redis::Client::open(url) {
            Ok(client) => client,
            Err(error) => {
                eprintln!("redis cache disabled: invalid url: {error}");
                return Self::disabled();
            }
        };
        // 超时压短：Redis 慢或不可达时不能把请求拖住，失败就退回数据库。
        let config = ConnectionManagerConfig::new()
            .set_connection_timeout(Some(Duration::from_secs(2)))
            .set_response_timeout(Some(Duration::from_secs(1)))
            .set_number_of_retries(1);
        match client.get_connection_manager_with_config(config).await {
            Ok(conn) => Self { conn: Some(conn) },
            Err(error) => {
                eprintln!("redis cache disabled: {error}");
                Self::disabled()
            }
        }
    }

    pub(crate) fn enabled(&self) -> bool {
        self.conn.is_some()
    }

    fn connection(&self) -> Option<ConnectionManager> {
        self.conn.clone()
    }

    /// 读缓存；反序列化失败当作未命中。
    pub(crate) async fn get_json<T: DeserializeOwned>(&self, key: &str) -> Option<T> {
        let mut conn = self.connection()?;
        let raw: Option<String> = conn.get(key).await.ok()?;
        raw.as_deref().and_then(|text| serde_json::from_str(text).ok())
    }

    /// 写缓存；写失败不影响请求结果。
    pub(crate) async fn set_json<T: Serialize>(&self, key: &str, value: &T) {
        let Some(mut conn) = self.connection() else {
            return;
        };
        let Ok(raw) = serde_json::to_string(value) else {
            return;
        };
        let _: Result<(), _> = conn.set_ex(key, raw, CACHE_TTL_SECS).await;
    }

    pub(crate) async fn delete(&self, keys: &[String]) {
        let Some(mut conn) = self.connection() else {
            return;
        };
        for key in keys {
            let _: Result<(), _> = conn.del(key).await;
        }
    }
}

pub(crate) fn overview_key(range: &str) -> String {
    format!("{OVERVIEW_KEY_PREFIX}{range}")
}

pub(crate) fn overview_keys() -> Vec<String> {
    OVERVIEW_RANGES.iter().map(|range| overview_key(range)).collect()
}

impl crate::Archive {
    pub(crate) async fn cache_get<T: DeserializeOwned>(&self, key: &str) -> Option<T> {
        self.cache.get_json(key).await
    }

    pub(crate) async fn cache_set<T: Serialize>(&self, key: &str, value: &T) {
        self.cache.set_json(key, value).await;
    }

    /// 让首页统计的三个跨度全部失效。场次入库、撤回、恢复后调用。
    pub(crate) async fn invalidate_overview(&self) {
        if self.cache.enabled() {
            self.cache.delete(&overview_keys()).await;
        }
    }
}
