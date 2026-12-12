use base64::Engine;
use std::net::IpAddr;
use std::time::Duration;
use tokio::process::Command;

/// Rejects non-http(s) URLs and obvious internal targets (basic SSRF guard).
pub fn validate_url(raw: &str) -> Result<String, String> {
    let url = raw.trim();
    let rest = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"))
        .ok_or("Only http:// and https:// URLs are allowed")?;
    let host_port = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host = host_port
        .rsplit_once('@')
        .map(|(_, h)| h)
        .unwrap_or(host_port)
        .trim_start_matches('[')
        .split(']')
        .next()
        .unwrap_or("");
    let host = host.split(':').next().unwrap_or("").to_lowercase();
    if host.is_empty() {
        return Err("URL has no host".into());
    }
    if host == "localhost" || host.ends_with(".local") || host.ends_with(".internal") {
        return Err("Internal hosts are not allowed".into());
    }
    if let Ok(ip) = host.parse::<IpAddr>() {
        let blocked = match ip {
            IpAddr::V4(v4) => v4.is_private() || v4.is_loopback() || v4.is_link_local() || v4.is_unspecified(),
            IpAddr::V6(v6) => v6.is_loopback() || v6.is_unspecified(),
        };
        if blocked {
            return Err("Private network addresses are not allowed".into());
        }
    }
    Ok(url.to_string())
}

/// Captures a screenshot with a headless browser. Defaults to the Playwright CLI
/// (`npx playwright screenshot`); override with SNAPSHOT_CMD.
pub async fn capture(url: &str) -> Result<String, String> {
    let url = validate_url(url)?;
    let cmd = std::env::var("SNAPSHOT_CMD").unwrap_or_else(|_| "npx playwright screenshot".into());
    let mut parts = cmd.split_whitespace();
    let program = parts.next().ok_or("SNAPSHOT_CMD is empty")?;
    let out = std::env::temp_dir().join(format!("vps-snapshot-{}.png", uuid::Uuid::new_v4()));

    let mut command = Command::new(program);
    command
        .args(parts)
        .arg("--viewport-size=1280,800")
        .arg("--wait-for-timeout=1500")
        .arg(&url)
        .arg(&out)
        .kill_on_drop(true);

    let output = tokio::time::timeout(Duration::from_secs(45), command.output())
        .await
        .map_err(|_| "Snapshot timed out".to_string())?
        .map_err(|e| format!("Could not start headless browser: {e}"))?;
    if !output.status.success() {
        return Err(format!(
            "Snapshot failed: {}",
            String::from_utf8_lossy(&output.stderr).lines().last().unwrap_or("unknown error")
        ));
    }
    let bytes = tokio::fs::read(&out).await.map_err(|e| e.to_string())?;
    let _ = tokio::fs::remove_file(&out).await;
    Ok(format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

#[cfg(test)]
mod tests {
    use super::validate_url;

    #[test]
    fn blocks_internal_and_non_http_urls() {
        assert!(validate_url("https://www.google.com").is_ok());
        assert!(validate_url("file:///etc/passwd").is_err());
        assert!(validate_url("http://localhost:8080").is_err());
        assert!(validate_url("http://127.0.0.1").is_err());
        assert!(validate_url("http://192.168.1.10/admin").is_err());
        assert!(validate_url("http://user@10.0.0.1").is_err());
    }
}
