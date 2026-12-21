// The shared desktop connector API also includes video, diagnostics and library editing.
#![allow(dead_code)]
use serde_json::{json, Value};
use std::collections::HashMap;
use tauri::{Manager, State};

#[path = "connector.rs"]
mod connector;
#[path = "connectors/mod.rs"]
mod connectors;
#[path = "media.rs"]
mod media;
#[path = "model.rs"]
mod model;
#[path = "mpv_errors.rs"]
mod mpv_errors;
#[path = "trace.rs"]
pub(crate) mod trace;
use connector::MusicConnector;
use media::duration_label;
pub use media::{MusicStream, MusicTrack, MusicVideoStream};
pub use model::*;
pub struct PhoneMusic(Vec<Box<dyn MusicConnector>>);
impl PhoneMusic {
    fn provider(&self, id: &str) -> Result<&dyn MusicConnector, String> {
        self.0
            .iter()
            .find(|p| p.id() == id)
            .map(|p| p.as_ref())
            .ok_or_else(|| "Unknown music source".into())
    }
}

pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("phone-music")
        .setup(|app, _| {
            app.manage(PhoneMusic(vec![
                Box::new(connectors::jellyfin::JellyfinConnector::new()),
                Box::new(connectors::plex::PlexConnector::new()),
                Box::new(connectors::subsonic::SubsonicConnector::new()),
                Box::new(connectors::soundcloud::SoundCloudConnector::new()),
            ]));
            Ok(())
        })
        .build()
}

#[tauri::command]
pub async fn music_connections(
    app: tauri::AppHandle,
    state: State<'_, PhoneMusic>,
) -> Result<Vec<MusicConnection>, String> {
    // Load persisted server sessions without fetching catalog rows.
    for p in &state.0 {
        p.restore_phone_session(&app).await;
    }
    Ok(state.0.iter().map(|p| p.connection()).collect())
}

#[tauri::command]
pub fn music_health(state: State<'_, PhoneMusic>) -> Vec<Value> {
    state
        .0
        .iter()
        .map(|p| {
            json!({
                "id":p.id(),"name":p.name(),"health":p.health(),"searchable":p.searchable(),
                "playable":p.playable(),"scrobbler":p.scrobbler()
            })
        })
        .collect()
}

#[tauri::command]
pub async fn music_connect(
    app: tauri::AppHandle,
    state: State<'_, PhoneMusic>,
    id: String,
    fields: HashMap<String, String>,
) -> Result<MusicConnection, String> {
    state.provider(&id)?.connect(&app, &fields).await
}
#[tauri::command]
pub async fn music_disconnect(
    app: tauri::AppHandle,
    state: State<'_, PhoneMusic>,
    id: String,
) -> Result<(), String> {
    state.provider(&id)?.disconnect(&app).await
}

#[tauri::command]
pub async fn music_browse_connector(
    app: tauri::AppHandle,
    state: State<'_, PhoneMusic>,
    connector: String,
) -> Result<Vec<MusicCatalogRow>, String> {
    state.provider(&connector)?.browse_home(&app).await
}
#[tauri::command]
pub async fn music_home_rows(
    app: tauri::AppHandle,
    state: State<'_, PhoneMusic>,
) -> Result<Vec<MusicCatalogRow>, String> {
    Ok(
        futures_util::future::join_all(state.0.iter().map(|p| p.browse_home(&app)))
            .await
            .into_iter()
            .flatten()
            .flatten()
            .collect(),
    )
}

#[tauri::command]
pub async fn music_search_typed(
    app: tauri::AppHandle,
    state: State<'_, PhoneMusic>,
    query: String,
    limit: usize,
    connector: Option<String>,
) -> Result<MusicSearchResults, String> {
    let provider = state.provider(connector.as_deref().unwrap_or("soundcloud"))?;
    provider
        .search_typed(&app, query.trim(), limit.min(100))
        .await
}
#[tauri::command]
pub async fn music_search(
    app: tauri::AppHandle,
    state: State<'_, PhoneMusic>,
    query: String,
    limit: usize,
    connector: Option<String>,
) -> Result<Vec<MusicTrack>, String> {
    Ok(music_search_typed(app, state, query, limit, connector)
        .await?
        .tracks)
}

#[tauri::command]
pub async fn music_catalog_playlist_page(
    app: tauri::AppHandle,
    state: State<'_, PhoneMusic>,
    playlist: MusicPlaylistRef,
    cursor: Option<String>,
) -> Result<MusicCatalogPage, String> {
    state
        .provider(&playlist.connector_id)?
        .playlist_page(&app, &playlist, cursor.as_deref())
        .await
}

#[tauri::command]
pub async fn music_play_track(
    app: tauri::AppHandle,
    state: State<'_, PhoneMusic>,
    mut track: MusicTrack,
    volume: f64,
    session: String,
) -> Result<(), String> {
    let id = track.connector_id.as_deref().ok_or("Missing source")?;
    let mut request = json!({
        "session": session, "audioOnly": true, "volume": volume.clamp(0.0, 1.0) * 100.0,
        "title": track.title, "artist": track.artist
    });
    if id == "radio" {
        request["url"] = json!(track.radio_url().await?);
    } else if id == "local" {
        let uri = track
            .source_id
            .filter(|s| s.starts_with("content://"))
            .ok_or("Missing file")?;
        request["url"] = json!(uri);
    } else {
        track.playback_url = None;
        let stream = state
            .provider(id)?
            .resolve(&app, &track)
            .await
            .map_err(|_| "Playback failed")?;
        stream.request_headers()?;
        request["url"] = json!(stream.url);
        request["headers"] = json!(stream.http_headers);
    }
    crate::mobile::phone_player::play(app.state(), request).await?;
    Ok(())
}

#[tauri::command]
pub async fn music_album_tracks(
    app: tauri::AppHandle,
    state: State<'_, PhoneMusic>,
    album: MusicAlbumRef,
) -> Result<Vec<MusicTrack>, String> {
    state
        .provider(&album.connector_id)?
        .album_tracks(&app, &album)
        .await
}

#[tauri::command]
pub async fn music_artist_top(
    app: tauri::AppHandle,
    state: State<'_, PhoneMusic>,
    artist: MusicArtistRef,
) -> Result<Vec<MusicTrack>, String> {
    state
        .provider(&artist.connector_id)?
        .artist_top(&app, &artist)
        .await
}

#[tauri::command]
pub async fn music_artist_rows(
    app: tauri::AppHandle,
    state: State<'_, PhoneMusic>,
    artist: MusicArtistRef,
) -> Result<Vec<MusicCatalogRow>, String> {
    state
        .provider(&artist.connector_id)?
        .artist_rows(&app, &artist)
        .await
}

#[tauri::command]
pub async fn music_station_tracks(
    app: tauri::AppHandle,
    state: State<'_, PhoneMusic>,
    station: MusicStationRef,
) -> Result<Vec<MusicTrack>, String> {
    state
        .provider(&station.connector_id)?
        .station_tracks(&app, &station)
        .await
}
