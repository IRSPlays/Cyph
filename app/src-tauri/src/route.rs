//! Which of the server's addresses to use right now: the home-network one when it answers, else the internet one.
//! Trying an address is safe anywhere: the TLS pin is checked before the token is sent, so a stranger's device at the
//! same private address gets nothing.

use std::future::Future;
use std::time::{Duration, Instant};

use serde_json::Value;

use crate::settings::Settings;

/// How long a choice is trusted before the home address is tried again.
const FRESH: Duration = Duration::from_secs(30);

/// "192.168.0.149:8443" is a home-network address; a tunnel or a public IP is not.
pub fn is_home(host: &str) -> bool {
    let ip = host.rsplit_once(':').map(|(h, _)| h).and_then(|h| h.parse::<std::net::Ipv4Addr>().ok());
    ip.is_some_and(|ip| ip.is_private())
}

/// Keep the addresses the server reports in /health. True when something changed and should be saved.
pub fn learn(s: &mut Settings, health: &Value) -> bool {
    let text = |k: &str| health.get(k).and_then(Value::as_str).unwrap_or_default().trim().to_string();
    let (lan, public) = (text("lan"), text("public"));
    let mut changed = false;
    if is_home(&lan) && lan != s.lan {
        s.lan = lan;
        changed = true;
    }
    if public.contains(':') && !public.contains(['/', ' ']) && public != s.public {
        s.public = public;
        changed = true;
    }
    changed
}

#[derive(Default)]
pub struct Route {
    last: tokio::sync::Mutex<Option<(Instant, String)>>,
}

impl Route {
    /// The address to use. `probe` asks an address for /health (None: it did not answer as our server).
    pub async fn choose<F, Fut>(&self, s: &mut Settings, probe: F) -> (String, bool)
    where
        F: Fn(String) -> Fut,
        Fut: Future<Output = Option<Value>>,
    {
        let mut last = self.last.lock().await;          // one look at a time: the others wait for its answer
        if let Some((when, host)) = last.as_ref() {
            if when.elapsed() < FRESH {
                return (host.clone(), false);
            }
        }
        let home = |s: &Settings| if !s.lan.is_empty() { Some(s.lan.clone()) } else { is_home(&s.host).then(|| s.host.clone()) };
        let away = |s: &Settings| if !s.public.is_empty() { s.public.clone() } else { s.host.clone() };
        let mut changed = false;
        let mut chosen = None;
        let tried = home(s);
        if let Some(lan) = tried.clone() {
            if let Some(health) = probe(lan.clone()).await {
                changed = learn(s, &health);
                chosen = Some(lan);
            }
        }
        let chosen = match chosen {
            Some(h) => h,
            None => {
                let mut pick = away(s);
                // nothing known about the home network yet: the server says where it is
                if tried.is_none() {
                    if let Some(health) = probe(pick.clone()).await {
                        changed |= learn(s, &health);
                        match home(s) {
                            Some(lan) if probe(lan.clone()).await.is_some() => pick = lan,
                            _ => {}
                        }
                    }
                }
                pick
            }
        };
        *last = Some((Instant::now(), chosen.clone()));
        (chosen, changed)
    }

    /// The address chosen last, for the settings screen.
    pub async fn current(&self) -> String {
        self.last.lock().await.as_ref().map(|(_, h)| h.clone()).unwrap_or_default()
    }

    /// The last choice failed: look again next time.
    pub async fn forget(&self) {
        *self.last.lock().await = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::Mutex;

    fn paired(host: &str, lan: &str, public: &str) -> Settings {
        Settings { host: host.into(), fp: "f".into(), token: Some("t".into()), lan: lan.into(), public: public.into(), ..Default::default() }
    }

    /// A network where only `up` answers; remembers who was asked.
    fn net<'a>(up: &'a [&'a str], asked: &'a Mutex<Vec<String>>) -> impl Fn(String) -> std::future::Ready<Option<Value>> + 'a {
        move |h: String| {
            asked.lock().unwrap().push(h.clone());
            std::future::ready(up.contains(&h.as_str()).then(|| json!({"ok": true, "public": "1.2.3.4:999", "lan": "192.168.0.149:8443"})))
        }
    }

    const LAN: &str = "192.168.0.149:8443";
    const PUB: &str = "1.2.3.4:999";

    #[test]
    fn home_addresses_are_told_apart_from_internet_ones() {
        for h in ["192.168.0.149:8443", "10.0.0.5:8443", "172.16.1.1:1"] {
            assert!(is_home(h), "{h}");
        }
        for h in ["209.25.142.16:62769", "abc.playit.gg:12345", "172.32.0.1:1", "127.0.0.1:8443", "junk"] {
            assert!(!is_home(h), "{h}");
        }
    }

    #[tokio::test]
    async fn at_home_the_lan_address_wins() {
        let asked = Mutex::new(vec![]);
        let (got, _) = Route::default().choose(&mut paired(PUB, LAN, PUB), net(&[LAN, PUB], &asked)).await;
        assert_eq!(got, LAN);
        assert_eq!(*asked.lock().unwrap(), vec![LAN]);
    }

    #[tokio::test]
    async fn away_from_home_the_internet_address_is_used() {
        let asked = Mutex::new(vec![]);
        let (got, _) = Route::default().choose(&mut paired(PUB, LAN, PUB), net(&[PUB], &asked)).await;
        assert_eq!(got, PUB);
    }

    #[tokio::test]
    async fn a_phone_paired_over_the_internet_learns_the_home_address_and_then_uses_it() {
        let asked = Mutex::new(vec![]);
        let mut s = paired(PUB, "", "");
        let (got, changed) = Route::default().choose(&mut s, net(&[LAN, PUB], &asked)).await;
        assert!(changed);
        assert_eq!((s.lan.as_str(), s.public.as_str()), (LAN, PUB));
        assert_eq!(got, LAN);
    }

    #[tokio::test]
    async fn a_pc_paired_at_home_falls_back_to_the_internet_when_the_lan_is_gone() {
        let asked = Mutex::new(vec![]);
        let mut s = paired(LAN, "", "");
        let route = Route::default();
        assert_eq!(route.choose(&mut s, net(&[LAN], &asked)).await.0, LAN);
        route.forget().await;
        assert_eq!(route.choose(&mut s, net(&[PUB], &asked)).await.0, PUB);
    }

    #[tokio::test]
    async fn the_choice_is_remembered_until_it_fails() {
        let asked = Mutex::new(vec![]);
        let route = Route::default();
        let mut s = paired(PUB, LAN, PUB);
        route.choose(&mut s, net(&[LAN], &asked)).await;
        route.choose(&mut s, net(&[LAN], &asked)).await;
        assert_eq!(asked.lock().unwrap().len(), 1);
        route.forget().await;
        route.choose(&mut s, net(&[LAN], &asked)).await;
        assert_eq!(asked.lock().unwrap().len(), 2);
    }

    #[test]
    fn only_a_home_address_is_accepted_as_the_lan_one() {
        let mut s = paired(PUB, "", "");
        assert!(!learn(&mut s, &json!({"lan": "8.8.8.8:8443", "public": ""})));
        assert_eq!(s.lan, "");
        assert!(learn(&mut s, &json!({"lan": LAN})));
        assert!(!learn(&mut s, &json!({"lan": LAN})));
    }
}
