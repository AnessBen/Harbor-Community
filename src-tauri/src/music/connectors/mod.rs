#[cfg(desktop)]
pub mod catalog;
pub mod jellyfin;
#[cfg(desktop)]
pub mod local;
pub mod plex;
pub mod soundcloud;
pub mod subsonic;
#[cfg(desktop)]
pub mod youtube_music;

#[cfg(desktop)]
use super::registry::ConnectorRegistry;

#[cfg(desktop)]
pub fn register(registry: &ConnectorRegistry) -> Result<(), String> {
    registry.register(Box::new(youtube_music::YouTubeMusicConnector::new()))?;
    registry.register(Box::new(soundcloud::SoundCloudConnector::new()))?;
    registry.register(Box::new(catalog::CatalogConnector::new()))?;
    registry.register(Box::new(local::LocalConnector::new()))?;
    registry.register(Box::new(subsonic::SubsonicConnector::new()))?;
    registry.register(Box::new(jellyfin::JellyfinConnector::new()))?;
    registry.register(Box::new(plex::PlexConnector::new()))
}
