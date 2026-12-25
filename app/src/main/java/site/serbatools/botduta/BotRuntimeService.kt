package site.serbatools.botduta

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import java.io.File
import java.util.zip.ZipFile

/**
 * Foreground service pemilik runtime Node.js lokal (main.js).
 *
 * Memperbaiki batasan versi 0.3.10:
 *  - Kini terdaftar di AndroidManifest.xml dan benar-benar dijalankan
 *    MainActivity (startForegroundService).
 *  - JNI startNodeWithArguments kini tersedia untuk class ini
 *    (lihat native-lib.cpp).
 *  - Folder data aplikasi (filesDir) dikirim sebagai argv[2] ke main.js
 *    sehingga profil bot & settings tersimpan di filesDir dan TIDAK ikut
 *    terhapus saat folder runtime project diekstrak ulang.
 *  - Folder botduta/data (state resume) dicadangkan & dikembalikan saat
 *    ekstraksi ulang runtime.
 *  - Partial WakeLock ditahan selama runtime hidup agar CPU tidak tidur
 *    dan koneksi bot tidak terputus oleh doze mode.
 */
class BotRuntimeService : Service() {

    companion object {
        private const val TAG = "BotDUTA"
        private const val CHANNEL_ID = "botduta_runtime"
        private const val NOTIFICATION_ID = 3210
        private const val RUNTIME_DIR_NAME = "nodejs-project-0.4.0"
        private const val PRESERVE_DIR_NAME = "botduta-preserved-data"

        @Volatile
        private var nodeStarted = false
    }

    private var wakeLock: PowerManager.WakeLock? = null

    external fun startNodeWithArguments(arguments: Array<String>): Int

    override fun onCreate() {
        super.onCreate()
        try {
            System.loadLibrary("node")
            System.loadLibrary("native-lib")
        } catch (error: Throwable) {
            Log.e(TAG, "Gagal memuat libnode/native-lib", error)
        }
        createNotificationChannel()
        startForegroundCompat()
        acquireWakeLock()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startRuntimeOnce()
        return START_STICKY
    }

    override fun onDestroy() {
        releaseWakeLock()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun startForegroundCompat() {
        val openAppIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE
        )
        val notification: Notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentTitle("BotDUTA aktif")
            .setContentText("Runtime bot Minecraft berjalan. Ketuk untuk membuka aplikasi.")
            .setContentIntent(openAppIntent)
            .setOngoing(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(NOTIFICATION_ID, notification, android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun acquireWakeLock() {
        try {
            val powerManager = getSystemService(POWER_SERVICE) as PowerManager
            wakeLock = powerManager.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "BotDUTA:Runtime").apply {
                setReferenceCounted(false)
                acquire()
            }
        } catch (error: Exception) {
            Log.w(TAG, "WakeLock tidak bisa diambil: ${error.message}")
            wakeLock = null
        }
    }

    private fun releaseWakeLock() {
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        } catch (_: Exception) {
        }
        wakeLock = null
    }

    private fun startRuntimeOnce() {
        synchronized(BotRuntimeService::class.java) {
            if (nodeStarted) return
            nodeStarted = true
        }
        Thread({
            try {
                val projectDir = File(filesDir, RUNTIME_DIR_NAME)
                ensureRuntimeExtracted(projectDir)
                require(File(projectDir, "node_modules/mineflayer/package.json").isFile) { "Mineflayer tidak ikut terkemas" }
                require(File(projectDir, "node_modules/minecraft-protocol/package.json").isFile) { "minecraft-protocol tidak ikut terkemas" }
                require(File(projectDir, "node_modules/minecraft-data/package.json").isFile) { "minecraft-data tidak ikut terkemas" }
                require(File(projectDir, "package-lock.json").isFile) { "package-lock.json tidak ikut terkemas" }
                require(File(projectDir, "runtime-pins.json").isFile) { "runtime-pins.json tidak ikut terkemas" }
                require(File(projectDir, "runtime-build-info.json").isFile) { "runtime-build-info.json tidak ikut terkemas" }
                // argv[2] = filesDir (folder data persisten): profil bot,
                // settings global dan log console disimpan di sana oleh main.js.
                Log.i(TAG, "Memulai Node runtime (main=${File(projectDir, "main.js").absolutePath}, data=${filesDir.absolutePath})")
                val exitCode = startNodeWithArguments(
                    arrayOf("node", File(projectDir, "main.js").absolutePath, filesDir.absolutePath)
                )
                Log.e(TAG, "Node runtime exited with code $exitCode")
            } catch (error: Throwable) {
                // Throwable (bukan Exception saja) agar UnsatisfiedLinkError
                // dari libnode yang gagal dimuat juga tercatat, bukan crash diam-diam.
                Log.e(TAG, "Runtime startup failed", error)
            } finally {
                synchronized(BotRuntimeService::class.java) { nodeStarted = false }
                stopSelf()
            }
        }, "BotDUTA-Node-Runtime").start()
    }

    /**
     * Ekstrak assets/nodejs-project ke filesDir bila fingerprint berubah.
     * Folder botduta/data (state resume per username) dicadangkan ke cache
     * dan dikembalikan setelah ekstraksi, agar update APK tidak menghapus
     * state Recovery bot.
     */
    private fun ensureRuntimeExtracted(projectDir: File) {
        val runtimeMarker = File(projectDir, ".botduta-runtime-fingerprint")
        val manifestText = assets.open("nodejs-project/runtime-manifest.json")
            .bufferedReader().use { it.readText().trim() }
        // Fingerprint WAJIB berubah setiap APK diperbarui. Isi manifest hasil
        // CI hanya berubah bila lockfile berubah, jadi perubahan file JS saja
        // dulu membuat ekstraksi lama tertahan dan kode lama terus berjalan
        // meski APK baru sudah terpasang.
        val packageInfo = packageManager.getPackageInfo(packageName, 0)
        val expectedManifest = manifestText + "|" + packageInfo.lastUpdateTime + "|" + packageInfo.versionName
        require(expectedManifest.isNotBlank()) { "Runtime manifest kosong" }

        val preservedData = File(cacheDir, PRESERVE_DIR_NAME)
        val existingStateDir = File(projectDir, "botduta/data")
        val needsExtract =
            !runtimeMarker.exists() || runtimeMarker.readText().trim() != expectedManifest

        if (!needsExtract) {
            // Tetap pastikan main.js terbaru terpasang bila marker sama tapi
            // file hilang (mis. pembersihan parsial oleh sistem).
            if (File(projectDir, "main.js").isFile) return
        }

        var backedUp = false
        if (existingStateDir.isDirectory) {
            try {
                preservedData.deleteRecursively()
                copyDirectory(existingStateDir, preservedData)
                backedUp = preservedData.exists() && (preservedData.listFiles()?.isNotEmpty() == true)
            } catch (error: Exception) {
                Log.w(TAG, "Cadangan state resume gagal: ${error.message}")
            }
        }

        projectDir.deleteRecursively()
        Log.i(TAG, "Mulai ekstraksi runtime ke ${projectDir.absolutePath}")
        extractNodeProjectAssets(projectDir)
        runtimeMarker.writeText(expectedManifest)

        if (backedUp) {
            try {
                val restoredDir = File(projectDir, "botduta/data")
                restoredDir.mkdirs()
                copyDirectory(preservedData, restoredDir)
            } catch (error: Exception) {
                Log.w(TAG, "Pemulihan state resume gagal: ${error.message}")
            }
        }
    }

    private fun copyDirectory(source: File, destination: File) {
        if (!source.isDirectory) return
        destination.mkdirs()
        source.listFiles()?.forEach { child ->
            val target = File(destination, child.name)
            if (child.isDirectory) copyDirectory(child, target) else child.copyTo(target, overwrite = true)
        }
    }

    /**
     * Ekstrak assets/nodejs-project dari APK dalam SATU lintasan sequential
     * (APK adalah file ZIP). Cara lama memakai AssetManager.list() rekursif
     * untuk setiap folder — dengan puluhan ribu file di node_modules
     * (snapshot minecraft-data ~441MB) itu sangat lambat di emulator/device
     * dan Node tidak kunjung start (smoke test timeout). ZipFile membaca
     * central directory sekali lalu men-stream tiap entri secara berurutan.
     */
    private fun extractNodeProjectAssets(projectDir: File) {
        val prefix = "assets/nodejs-project/"
        var fileCount = 0
        ZipFile(File(applicationInfo.sourceDir)).use { zip ->
            val entries = zip.entries()
            while (entries.hasMoreElements()) {
                val entry = entries.nextElement()
                if (entry.isDirectory || !entry.name.startsWith(prefix)) continue
                val relative = entry.name.removePrefix(prefix)
                if (relative.isEmpty()) continue
                val dest = File(projectDir, relative)
                dest.parentFile?.mkdirs()
                zip.getInputStream(entry).use { input ->
                    dest.outputStream().use { output -> input.copyTo(output, 64 * 1024) }
                }
                fileCount++
                if (fileCount % 1000 == 0) {
                    Log.i(TAG, "Ekstraksi runtime: $fileCount file (terakhir: ${entry.name})")
                }
            }
        }
        Log.i(TAG, "Ekstraksi runtime selesai: $fileCount file")
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(CHANNEL_ID, "BotDUTA Runtime", NotificationManager.IMPORTANCE_LOW)
            channel.description = "Menampilkan status runtime bot Minecraft yang dimulai pengguna"
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        }
    }
}
