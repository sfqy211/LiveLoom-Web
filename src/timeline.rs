use crate::ApiError;
use liveloom_contract::{Batch, Interval};
use std::collections::HashMap;

const MIN_MS: i64 = 1_230_768_000_000;
const MAX_MS: i64 = 253_402_300_799_999;

fn decimal_id(value: &str) -> bool {
    !value.starts_with('0')
        && !value.is_empty()
        && value.len() <= 20
        && value.bytes().all(|c| c.is_ascii_digit())
        && value.parse::<u64>().is_ok()
}

fn bounded_text(value: &str, max: usize) -> bool {
    !value.trim().is_empty() && value.len() <= max && !value.contains('\0')
}

pub(crate) fn validate(batch: &Batch) -> Result<(), ApiError> {
    if !decimal_id(&batch.streamer_uid) || !decimal_id(&batch.room_id) {
        return Err(ApiError::invalid("invalid streamer_uid or room_id"));
    }
    if !bounded_text(&batch.streamer_name, 512) || !bounded_text(&batch.title, 2048) {
        return Err(ApiError::invalid("invalid streamer_name or title"));
    }
    if !(MIN_MS..=MAX_MS).contains(&batch.live_start_ms) {
        return Err(ApiError::invalid("live_start_ms must be Unix milliseconds"));
    }
    if batch.events.is_empty() && batch.coverage.is_empty() {
        return Err(ApiError::invalid("batch has no events or coverage"));
    }
    for interval in &batch.coverage {
        if interval.start_ms < batch.live_start_ms
            || interval.start_ms >= interval.end_ms
            || interval.end_ms > MAX_MS
        {
            return Err(ApiError::invalid("invalid coverage interval"));
        }
    }
    let mut by_id = HashMap::new();
    for event in &batch.events {
        if !bounded_text(&event.message_id, 512)
            || !bounded_text(&event.text, 131072)
            || !(batch.live_start_ms..=MAX_MS).contains(&event.event_ts_ms)
        {
            return Err(ApiError::invalid("invalid event"));
        }
        if let Some(previous) = by_id.insert(&event.message_id, event) {
            if previous != event {
                return Err(ApiError::conflict("message_id has conflicting content"));
            }
        }
    }
    Ok(())
}

pub(crate) fn merge(mut coverage: Vec<Interval>) -> Vec<Interval> {
    coverage.sort_unstable_by_key(|item| (item.start_ms, item.end_ms));
    let mut merged: Vec<Interval> = Vec::new();
    for interval in coverage {
        if let Some(last) = merged.last_mut() {
            if interval.start_ms <= last.end_ms {
                last.end_ms = last.end_ms.max(interval.end_ms);
                continue;
            }
        }
        merged.push(interval);
    }
    merged
}

pub(crate) fn gaps(start: i64, observed_until: i64, merged: &[Interval]) -> Vec<Interval> {
    let mut gaps = Vec::new();
    let mut cursor = start;
    for interval in merged {
        if cursor < interval.start_ms {
            gaps.push(Interval {
                start_ms: cursor,
                end_ms: interval.start_ms,
            });
        }
        cursor = interval.end_ms;
    }
    if cursor < observed_until {
        gaps.push(Interval {
            start_ms: cursor,
            end_ms: observed_until,
        });
    }
    gaps
}

#[cfg(test)]
mod tests {
    use super::*;

    fn span(start_ms: i64, end_ms: i64) -> Interval {
        Interval { start_ms, end_ms }
    }

    #[test]
    fn adjacent_duplicates_and_overlaps_form_one_interval() {
        let coverage = merge(vec![
            span(5, 8),
            span(3, 6),
            span(10, 12),
            span(8, 10),
            span(5, 8),
        ]);
        assert_eq!(coverage, [span(3, 12)]);
        assert_eq!(gaps(0, 15, &coverage), [span(0, 3), span(12, 15)]);
    }

    #[test]
    fn event_only_session_has_no_confirmed_connection_interval() {
        assert_eq!(gaps(0, 8, &[]), [span(0, 8)]);
        assert!(gaps(0, 8, &[span(0, 8)]).is_empty());
    }
}
