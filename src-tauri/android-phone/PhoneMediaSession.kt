package app.harbor

import android.app.Activity
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Handler
import android.os.SystemClock
import kotlin.math.abs

/** One Android session per mpv instance. System controls follow mpv's playback clock. */
internal class PhoneMediaSession(
    host: Activity,
    private val title: String,
    private val artist: String,
    callback: MediaSession.Callback,
    handler: Handler
) {
    private val session = MediaSession(host, "Harbor").apply { setCallback(callback, handler) }
    private var publishedDuration = -1L
    private var previous: PlaybackState? = null

    fun update(playing: Boolean, buffering: Boolean, position: Double, duration: Double, rate: Double, seekable: Boolean) {
        val length = (duration * 1000).toLong()
        if (publishedDuration != length) {
            publishedDuration = length
            val metadata = MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, title.ifBlank { "Harbor" })
            if (artist.isNotBlank()) metadata.putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
            if (length > 0) metadata.putLong(MediaMetadata.METADATA_KEY_DURATION, length)
            session.setMetadata(metadata.build())
        }
        val state = when {
            !playing -> PlaybackState.STATE_PAUSED
            buffering -> PlaybackState.STATE_BUFFERING
            else -> PlaybackState.STATE_PLAYING
        }
        var actions = PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE
        if (seekable) actions = actions or PlaybackState.ACTION_SEEK_TO or
            PlaybackState.ACTION_REWIND or PlaybackState.ACTION_FAST_FORWARD
        val millis = (position * 1000).toLong().coerceAtLeast(0)
        val speed = if (state == PlaybackState.STATE_PLAYING) rate.toFloat() else 0f
        val now = SystemClock.elapsedRealtime()
        previous?.let {
            val elapsed = ((now - it.lastPositionUpdateTime) * it.playbackSpeed).toLong()
            if (it.state == state && it.actions == actions && it.playbackSpeed == speed &&
                abs(millis - it.position - elapsed) < 400) return
        }
        val snapshot = PlaybackState.Builder().setActions(actions)
            .setState(state, millis, speed, now).build()
        session.setPlaybackState(snapshot)
        previous = snapshot
        if (!session.isActive) session.isActive = true
    }

    fun release() {
        session.isActive = false
        session.setCallback(null)
        session.release()
    }
}
