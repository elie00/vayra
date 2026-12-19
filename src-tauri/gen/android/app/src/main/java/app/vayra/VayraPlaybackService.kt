package app.vayra

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log
import androidx.annotation.OptIn
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaStyleNotificationHelper
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Foreground service hosting VAYRA's media playback and background transfer notifications.
 * Kept as a plain Service so it does not compete with HarborExoBridge's MediaSession lifecycle.
 */
@OptIn(UnstableApi::class)
class VayraPlaybackService : Service() {

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        serviceRunning = true
        ensureChannels(this)

        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val showPlayback = playbackActive
        val showTransfers = transferActive

        if (!showPlayback && !showTransfers) {
            // Satisfy startForegroundService contract on API 26+ if a stop raced with start.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                try {
                    val placeholder = buildTransferNotification(this)
                    startForegroundCompat(NOTIF_ID_TRANSFERS, placeholder, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
                } catch (_: Exception) {
                }
            }
            nm.cancel(NOTIF_ID_PLAYBACK)
            nm.cancel(NOTIF_ID_TRANSFERS)
            stopForeground(STOP_FOREGROUND_REMOVE)
            serviceRunning = false
            stopSelf(startId)
            return START_NOT_STICKY
        }

        val playbackNotif = if (showPlayback) buildPlaybackNotification(this) else null
        val transferNotif = if (showTransfers) buildTransferNotification(this) else null

        var fgsType = 0
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            if (showPlayback) fgsType = fgsType or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
            if (showTransfers) fgsType = fgsType or ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
        }

        val primaryId = if (playbackNotif != null) NOTIF_ID_PLAYBACK else NOTIF_ID_TRANSFERS
        val primaryNotif = playbackNotif ?: transferNotif!!

        try {
            startForegroundCompat(primaryId, primaryNotif, fgsType)
        } catch (e: SecurityException) {
            Log.w(TAG, "Unable to start foreground service: ${e.message}")
            postSafe(nm, primaryId, primaryNotif)
        } catch (e: IllegalStateException) {
            // Covers ForegroundServiceStartNotAllowedException on API 31+ without API-gated catch.
            Log.w(TAG, "Foreground service start not allowed: ${e.message}")
            postSafe(nm, primaryId, primaryNotif)
        }

        if (playbackNotif != null && transferNotif != null) {
            postSafe(nm, NOTIF_ID_TRANSFERS, transferNotif)
        } else if (playbackNotif == null) {
            nm.cancel(NOTIF_ID_PLAYBACK)
        } else if (transferNotif == null) {
            nm.cancel(NOTIF_ID_TRANSFERS)
        }

        return START_NOT_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        if (!playbackPlaying && !transferActive) {
            playbackActive = false
            activeSession = null
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.cancel(NOTIF_ID_PLAYBACK)
            nm.cancel(NOTIF_ID_TRANSFERS)
            stopForeground(STOP_FOREGROUND_REMOVE)
            serviceRunning = false
            stopSelf()
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        serviceRunning = false
        if (!playbackActive && !transferActive) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.cancel(NOTIF_ID_PLAYBACK)
            nm.cancel(NOTIF_ID_TRANSFERS)
        }
        super.onDestroy()
    }

    private fun startForegroundCompat(id: Int, notification: Notification, fgsType: Int) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && fgsType != 0) {
            startForeground(id, notification, fgsType)
        } else {
            startForeground(id, notification)
        }
    }

    companion object {
        private const val TAG = "VayraPlaybackService"
        private const val CHANNEL_PLAYBACK = "vayra_playback"
        private const val CHANNEL_TRANSFERS = "vayra_transfers"
        private const val NOTIF_ID_PLAYBACK = 4101
        private const val NOTIF_ID_TRANSFERS = 4102
        private const val ACTION_SYNC = "app.vayra.action.SYNC_FOREGROUND"
        private const val MAX_ARTWORK_PX = 256

        private val mainHandler = Handler(Looper.getMainLooper())
        private val artworkExecutor = Executors.newSingleThreadExecutor()

        @Volatile private var serviceRunning = false
        @Volatile private var activeSession: MediaSession? = null
        @Volatile private var playbackTitle: String? = null
        @Volatile private var playbackSubtitle: String? = null
        @Volatile private var playbackArtworkUrl: String? = null
        @Volatile private var playbackPlaying = false
        @Volatile private var playbackActive = false
        @Volatile private var transferActive = false
        @Volatile private var transferLabel: String? = null

        @Volatile private var cachedArtworkUrl: String? = null
        @Volatile private var cachedArtworkBitmap: Bitmap? = null

        fun updatePlayback(
            context: Context,
            session: MediaSession?,
            title: String?,
            subtitle: String?,
            artworkUrl: String?,
            isPlaying: Boolean,
        ) {
            val appContext = context.applicationContext
            activeSession = session
            playbackTitle = title?.takeIf { it.isNotBlank() }
            playbackSubtitle = subtitle?.takeIf { it.isNotBlank() }
            playbackArtworkUrl = artworkUrl?.takeIf { it.isNotBlank() }
            playbackPlaying = isPlaying && session != null
            playbackActive = session != null

            if (playbackActive) {
                maybeFetchArtwork(appContext, playbackArtworkUrl)
            } else if (!transferActive) {
                cachedArtworkUrl = null
                cachedArtworkBitmap = null
            }

            if (playbackActive && !isPlaying && serviceRunning) {
                // Already running: update paused notification without re-triggering FGS start.
                mainHandler.post {
                    if (playbackActive) {
                        ensureChannels(appContext)
                        val nm = appContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                        postSafe(nm, NOTIF_ID_PLAYBACK, buildPlaybackNotification(appContext))
                    }
                }
                return
            }

            if (!playbackActive) {
                mainHandler.post {
                    val nm = appContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                    nm.cancel(NOTIF_ID_PLAYBACK)
                }
                stopIfIdle(appContext)
                if (transferActive) syncService(appContext)
                return
            }

            syncService(appContext)
        }

        fun updateTransfers(context: Context, active: Boolean, label: String?) {
            val appContext = context.applicationContext
            transferActive = active
            transferLabel = label?.takeIf { it.isNotBlank() }

            if (!active) {
                mainHandler.post {
                    val nm = appContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                    nm.cancel(NOTIF_ID_TRANSFERS)
                }
                stopIfIdle(appContext)
                if (playbackActive) syncService(appContext)
                return
            }

            syncService(appContext)
        }

        fun stopIfIdle(context: Context) {
            if (playbackActive || transferActive) return
            val appContext = context.applicationContext
            mainHandler.post {
                if (playbackActive || transferActive) return@post
                val nm = appContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                nm.cancel(NOTIF_ID_PLAYBACK)
                nm.cancel(NOTIF_ID_TRANSFERS)
                try {
                    appContext.stopService(Intent(appContext, VayraPlaybackService::class.java))
                } catch (e: Exception) {
                    Log.w(TAG, "Failed to stop service: ${e.message}")
                }
                serviceRunning = false
            }
        }

        private fun syncService(appContext: Context) {
            if (!playbackActive && !transferActive) {
                stopIfIdle(appContext)
                return
            }
            val intent = Intent(appContext, VayraPlaybackService::class.java).apply {
                action = ACTION_SYNC
            }
            try {
                ContextCompat.startForegroundService(appContext, intent)
            } catch (e: SecurityException) {
                Log.w(TAG, "startForegroundService denied: ${e.message}")
                fallbackNotify(appContext)
            } catch (e: IllegalStateException) {
                // Covers ForegroundServiceStartNotAllowedException on API 31+.
                Log.w(TAG, "startForegroundService not allowed: ${e.message}")
                fallbackNotify(appContext)
            }
        }

        private fun fallbackNotify(appContext: Context) {
            mainHandler.post {
                ensureChannels(appContext)
                val nm = appContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                if (playbackActive) postSafe(nm, NOTIF_ID_PLAYBACK, buildPlaybackNotification(appContext))
                if (transferActive) postSafe(nm, NOTIF_ID_TRANSFERS, buildTransferNotification(appContext))
            }
        }

        private fun postSafe(nm: NotificationManager, id: Int, notification: Notification) {
            try {
                nm.notify(id, notification)
            } catch (e: SecurityException) {
                Log.w(TAG, "Notification permission missing: ${e.message}")
            }
        }

        private fun ensureChannels(context: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (nm.getNotificationChannel(CHANNEL_PLAYBACK) == null) {
                nm.createNotificationChannel(
                    NotificationChannel(
                        CHANNEL_PLAYBACK,
                        "Playback",
                        NotificationManager.IMPORTANCE_LOW,
                    ).apply {
                        description = "Media playback controls"
                        setShowBadge(false)
                    }
                )
            }
            if (nm.getNotificationChannel(CHANNEL_TRANSFERS) == null) {
                nm.createNotificationChannel(
                    NotificationChannel(
                        CHANNEL_TRANSFERS,
                        "Transfers",
                        NotificationManager.IMPORTANCE_LOW,
                    ).apply {
                        description = "Downloads and background transfers"
                        setShowBadge(false)
                    }
                )
            }
        }

        private fun launchMainIntent(context: Context): PendingIntent {
            val intent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            return PendingIntent.getActivity(
                context,
                0,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }

        private fun buildPlaybackNotification(context: Context): Notification {
            val title = playbackTitle ?: "VAYRA"
            val subtitle = playbackSubtitle
            val icon = if (playbackPlaying) android.R.drawable.ic_media_play else android.R.drawable.ic_media_pause
            val builder = NotificationCompat.Builder(context, CHANNEL_PLAYBACK)
                .setSmallIcon(icon)
                .setContentTitle(title)
                .setContentIntent(launchMainIntent(context))
                .setOngoing(playbackPlaying)
                .setSilent(true)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setPriority(NotificationCompat.PRIORITY_LOW)

            if (subtitle != null) {
                builder.setContentText(subtitle)
            }

            val url = playbackArtworkUrl
            val bmp = cachedArtworkBitmap
            if (url != null && url == cachedArtworkUrl && bmp != null && !bmp.isRecycled) {
                builder.setLargeIcon(bmp)
            }

            val session = activeSession
            if (session != null) {
                builder.setStyle(MediaStyleNotificationHelper.MediaStyle(session))
            }

            return builder.build()
        }

        private fun buildTransferNotification(context: Context): Notification {
            val text = transferLabel ?: "Background transfer"
            return NotificationCompat.Builder(context, CHANNEL_TRANSFERS)
                .setSmallIcon(android.R.drawable.stat_sys_download)
                .setContentTitle("VAYRA")
                .setContentText(text)
                .setContentIntent(launchMainIntent(context))
                .setOngoing(true)
                .setSilent(true)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .build()
        }

        private fun maybeFetchArtwork(appContext: Context, url: String?) {
            if (url.isNullOrBlank()) {
                cachedArtworkUrl = null
                cachedArtworkBitmap = null
                return
            }
            if (!url.startsWith("http://", ignoreCase = true) && !url.startsWith("https://", ignoreCase = true)) {
                return
            }
            if (url == cachedArtworkUrl && cachedArtworkBitmap != null) return

            artworkExecutor.execute {
                val bmp = fetchScaledBitmap(url) ?: return@execute
                cachedArtworkUrl = url
                cachedArtworkBitmap = bmp
                if (playbackActive && playbackArtworkUrl == url) {
                    mainHandler.post {
                        if (playbackActive && playbackArtworkUrl == url) {
                            ensureChannels(appContext)
                            val nm = appContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                            postSafe(nm, NOTIF_ID_PLAYBACK, buildPlaybackNotification(appContext))
                        }
                    }
                }
            }
        }

        private fun fetchScaledBitmap(urlStr: String): Bitmap? {
            var conn: HttpURLConnection? = null
            return try {
                conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 4000
                    readTimeout = 4000
                    instanceFollowRedirects = true
                }
                if (conn.responseCode !in 200..299) return null
                val bytes = conn.inputStream.use { it.readBytes() }
                if (bytes.isEmpty()) return null
                val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
                var sample = 1
                while (bounds.outWidth / sample > MAX_ARTWORK_PX * 2 || bounds.outHeight / sample > MAX_ARTWORK_PX * 2) {
                    sample *= 2
                }
                val opts = BitmapFactory.Options().apply { inSampleSize = sample }
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)
            } catch (_: Exception) {
                null
            } finally {
                conn?.disconnect()
            }
        }
    }
}
