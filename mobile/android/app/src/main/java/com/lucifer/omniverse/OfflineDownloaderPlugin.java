package com.lucifer.omniverse;

import android.content.Context;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URI;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(name = "OfflineDownloader")
public class OfflineDownloaderPlugin extends Plugin {

    private static final String DIR_NAME = "offline_anime";
    private static final String INDEX_FILE = "index.json";
    private static final String DEFAULT_UA =
        "Mozilla/5.0 (Linux; Android 15; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

    private final ExecutorService executor = Executors.newFixedThreadPool(4);
    private final Map<String, AtomicBoolean> cancelFlags = new ConcurrentHashMap<>();
    private static final List<AtomicBoolean> globalCancelFlags = java.util.Collections.synchronizedList(new ArrayList<>());
    private final Object indexLock = new Object();
    private final Object manifestLock = new Object();
    private volatile long lastEmitMs = 0L;
    private volatile int lastEmitPct = -1;

    static void cancelAllFromTaskRemoved() {
        synchronized (globalCancelFlags) {
            for (AtomicBoolean f : globalCancelFlags) {
                f.set(true);
            }
        }
    }

    private volatile ServerSocket serverSocket;
    private volatile int serverPort = 0;
    private volatile boolean serverRunning = false;

    @Override
    public void load() {
        super.load();
        ensureLocalServer();
    }

    @Override
    protected void handleOnDestroy() {
        serverRunning = false;
        try {
            if (serverSocket != null) serverSocket.close();
        } catch (Exception ignored) {}
        executor.shutdownNow();
        super.handleOnDestroy();
    }

    private File getRootDir() {
        Context ctx = getContext();
        File base = ctx.getExternalFilesDir(DIR_NAME);
        if (base == null) {
            base = new File(ctx.getFilesDir(), DIR_NAME);
        }
        if (!base.exists()) {
            base.mkdirs();
        }
        return base;
    }

    private String sanitizeId(String raw) {
        String s = raw == null ? "" : raw.replaceAll("[^A-Za-z0-9_-]", "_");
        if (s.isEmpty()) s = "dl_" + System.currentTimeMillis();
        return s.length() > 80 ? s.substring(0, 80) : s;
    }

    private synchronized String ensureLocalServer() {
        if (serverRunning && serverPort > 0) {
            return "http://127.0.0.1:" + serverPort;
        }
        try {
            final ServerSocket ss = new ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"));
            serverSocket = ss;
            serverPort = ss.getLocalPort();
            serverRunning = true;
            Thread t = new Thread(() -> {
                while (serverRunning && !ss.isClosed()) {
                    try {
                        final Socket client = ss.accept();
                        executor.execute(() -> serveClient(client));
                    } catch (IOException ignored) {
                        if (!serverRunning) break;
                    }
                }
            }, "OmniverseOfflineServer");
            t.setDaemon(true);
            t.start();
            return "http://127.0.0.1:" + serverPort;
        } catch (Exception e) {
            return "";
        }
    }

    private String guessMime(String name) {
        String lower = name.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".m3u8")) return "application/vnd.apple.mpegurl";
        if (lower.endsWith(".ts")) return "video/mp2t";
        if (lower.endsWith(".m4s") || lower.endsWith(".mp4")) return "video/mp4";
        if (lower.endsWith(".vtt")) return "text/vtt; charset=utf-8";
        if (lower.endsWith(".srt")) return "text/plain; charset=utf-8";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        return "application/octet-stream";
    }

    private void serveClient(Socket socket) {
        try (Socket s = socket) {
            s.setSoTimeout(15000);
            BufferedReader reader = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.UTF_8));
            OutputStream out = new BufferedOutputStream(s.getOutputStream());

            String requestLine = reader.readLine();
            if (requestLine == null || requestLine.isEmpty()) return;
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) return;
            String method = parts[0].toUpperCase(Locale.ROOT);
            String rawPath = parts[1];
            int qIdx = rawPath.indexOf('?');
            if (qIdx >= 0) rawPath = rawPath.substring(0, qIdx);
            String relPath = URLDecoder.decode(rawPath, "UTF-8");
            if (relPath.startsWith("/")) relPath = relPath.substring(1);

            String rangeHeader = null;
            String line;
            while ((line = reader.readLine()) != null && !line.isEmpty()) {
                if (line.toLowerCase(Locale.ROOT).startsWith("range:")) {
                    rangeHeader = line.substring(6).trim();
                }
            }

            if ("OPTIONS".equals(method)) {
                String pre = "HTTP/1.1 204 No Content\r\n"
                    + "Access-Control-Allow-Origin: *\r\n"
                    + "Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n"
                    + "Access-Control-Allow-Headers: Range, Content-Type\r\n\r\n";
                out.write(pre.getBytes(StandardCharsets.UTF_8));
                out.flush();
                return;
            }

            File root = getRootDir().getCanonicalFile();
            File target = new File(root, relPath).getCanonicalFile();
            if (!target.getPath().startsWith(root.getPath() + File.separator) || !target.isFile()) {
                byte[] body = "Not found".getBytes(StandardCharsets.UTF_8);
                String hdr = "HTTP/1.1 404 Not Found\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: " + body.length + "\r\n\r\n";
                out.write(hdr.getBytes(StandardCharsets.UTF_8));
                out.write(body);
                out.flush();
                return;
            }

            long fileLen = target.length();
            long start = 0;
            long end = fileLen - 1;
            boolean isPartial = false;

            if (rangeHeader != null && rangeHeader.startsWith("bytes=")) {
                String spec = rangeHeader.substring(6).trim();
                int dash = spec.indexOf('-');
                if (dash >= 0) {
                    String s1 = spec.substring(0, dash).trim();
                    String s2 = spec.substring(dash + 1).trim();
                    if (!s1.isEmpty()) start = Long.parseLong(s1);
                    if (!s2.isEmpty()) end = Long.parseLong(s2);
                    if (end >= fileLen) end = fileLen - 1;
                    if (start >= 0 && start <= end) isPartial = true;
                }
            }

            long contentLen = Math.max(0, end - start + 1);
            String status = isPartial ? "206 Partial Content" : "200 OK";
            StringBuilder hdr = new StringBuilder();
            hdr.append("HTTP/1.1 ").append(status).append("\r\n");
            hdr.append("Access-Control-Allow-Origin: *\r\n");
            hdr.append("Accept-Ranges: bytes\r\n");
            hdr.append("Content-Type: ").append(guessMime(target.getName())).append("\r\n");
            hdr.append("Content-Length: ").append(contentLen).append("\r\n");
            if (isPartial) {
                hdr.append("Content-Range: bytes ").append(start).append("-").append(end).append("/").append(fileLen).append("\r\n");
            }
            hdr.append("Connection: close\r\n\r\n");
            out.write(hdr.toString().getBytes(StandardCharsets.UTF_8));

            if (!"HEAD".equals(method) && contentLen > 0) {
                try (RandomAccessFile raf = new RandomAccessFile(target, "r")) {
                    raf.seek(start);
                    byte[] buf = new byte[32768];
                    long remaining = contentLen;
                    while (remaining > 0) {
                        int read = raf.read(buf, 0, (int) Math.min(buf.length, remaining));
                        if (read < 0) break;
                        out.write(buf, 0, read);
                        remaining -= read;
                    }
                }
            }
            out.flush();
        } catch (Exception ignored) {}
    }

    private JSONArray readIndexLocked() {
        File idx = new File(getRootDir(), INDEX_FILE);
        if (!idx.isFile()) return new JSONArray();
        try (FileInputStream fis = new FileInputStream(idx)) {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int r;
            while ((r = fis.read(buf)) != -1) bos.write(buf, 0, r);
            String txt = bos.toString("UTF-8").trim();
            return txt.isEmpty() ? new JSONArray() : new JSONArray(txt);
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    private void writeIndexLocked(JSONArray arr) {
        File idx = new File(getRootDir(), INDEX_FILE);
        try (FileOutputStream fos = new FileOutputStream(idx)) {
            fos.write(arr.toString().getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) {}
    }

    private void upsertIndex(JSONObject item) {
        synchronized (indexLock) {
            JSONArray arr = readIndexLocked();
            String id = item.optString("id");
            JSONArray out = new JSONArray();
            boolean replaced = false;
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                if (id.equals(o.optString("id"))) {
                    out.put(item);
                    replaced = true;
                } else {
                    out.put(o);
                }
            }
            if (!replaced) out.put(item);
            writeIndexLocked(out);
        }
    }

    private void removeFromIndex(String id) {
        synchronized (indexLock) {
            JSONArray arr = readIndexLocked();
            JSONArray out = new JSONArray();
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o != null && !id.equals(o.optString("id"))) out.put(o);
            }
            writeIndexLocked(out);
        }
    }

    private void deleteRecursive(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            File[] children = f.listFiles();
            if (children != null) {
                for (File c : children) deleteRecursive(c);
            }
        }
        f.delete();
    }

    private long dirSize(File f) {
        if (f == null || !f.exists()) return 0;
        if (f.isFile()) return f.length();
        long sum = 0;
        File[] children = f.listFiles();
        if (children != null) {
            for (File c : children) sum += dirSize(c);
        }
        return sum;
    }

    private HttpURLConnection openConn(String rawUrl, String referer, String origin, String ua) throws IOException {
        HttpURLConnection conn = (HttpURLConnection) new URL(rawUrl).openConnection();
        conn.setInstanceFollowRedirects(true);
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(30000);
        conn.setRequestProperty("User-Agent", (ua != null && !ua.isEmpty()) ? ua : DEFAULT_UA);
        if (referer != null && !referer.isEmpty()) conn.setRequestProperty("Referer", referer);
        if (origin != null && !origin.isEmpty()) conn.setRequestProperty("Origin", origin);
        return conn;
    }

    private byte[] fetchBytes(String rawUrl, String referer, String origin, String ua) throws IOException {
        HttpURLConnection conn = openConn(rawUrl, referer, origin, ua);
        try {
            int code = conn.getResponseCode();
            if (code >= 400) throw new IOException("HTTP " + code + " for " + rawUrl);
            try (InputStream is = new BufferedInputStream(conn.getInputStream());
                 ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
                byte[] buf = new byte[16384];
                int r;
                while ((r = is.read(buf)) != -1) bos.write(buf, 0, r);
                return bos.toByteArray();
            }
        } finally {
            conn.disconnect();
        }
    }

    private String resolveUrl(String baseUrl, String relative) {
        try {
            return new URI(baseUrl).resolve(relative.trim()).toString();
        } catch (Exception e) {
            return relative.trim();
        }
    }

    private void emitProgress(String id, String status, int percent, long bytes, long total, String error) {
        JSObject data = new JSObject();
        data.put("id", id);
        data.put("status", status);
        data.put("percent", percent);
        data.put("bytesDownloaded", bytes);
        data.put("totalBytes", total);
        if (error != null && !error.isEmpty()) data.put("error", error);
        notifyListeners("downloadProgress", data);
    }

    private JSONObject decorateItem(JSONObject raw, String baseUrl) {
        JSONObject copy;
        try {
            copy = new JSONObject(raw.toString());
            String id = copy.optString("id");
            String mainFile = copy.optString("mainFile");
            if (!baseUrl.isEmpty() && !mainFile.isEmpty()) {
                copy.put("localPlayUrl", baseUrl + "/" + id + "/" + mainFile);
            }
            String subFile = copy.optString("subFile");
            if (!baseUrl.isEmpty() && !subFile.isEmpty()) {
                copy.put("localSubtitleUrl", baseUrl + "/" + id + "/" + subFile);
            }
            String coverFile = copy.optString("coverFile");
            if (!baseUrl.isEmpty() && !coverFile.isEmpty()) {
                copy.put("localCoverUrl", baseUrl + "/" + id + "/" + coverFile);
            }
        } catch (Exception e) {
            return raw;
        }
        return copy;
    }

    @PluginMethod
    public void startDownload(PluginCall call) {
        String id = sanitizeId(call.getString("id"));
        String streamUrl = call.getString("streamUrl", "").trim();
        if (streamUrl.isEmpty() || !streamUrl.toLowerCase(Locale.ROOT).startsWith("http")) {
            call.reject("A valid HTTP/HTTPS .m3u8 or .mp4 streamUrl is required.");
            return;
        }
        String title = call.getString("title", "Episode");
        int episode = call.getInt("episode", 1);
        String audioMode = call.getString("audioMode", "sub");
        String mediaType = call.getString("mediaType", "anime");
        String referer = call.getString("referer", "");
        String origin = call.getString("origin", "");
        String ua = call.getString("userAgent", DEFAULT_UA);
        String subtitleUrl = call.getString("subtitleUrl", "");
        String coverUrl = call.getString("coverUrl", "");
        int durationMinutes = call.getInt("durationMinutes", 24);
        int rowNumber = call.getInt("rowNumber", 0);

        AtomicBoolean cancelled = new AtomicBoolean(false);
        cancelFlags.put(id, cancelled);
        globalCancelFlags.add(cancelled);
        OfflineDownloadService.startOrUpdate(getContext(), "Downloading " + title + " Ep " + episode + " • 0%", 0);

        String baseUrl = ensureLocalServer();
        JSONObject meta = new JSONObject();
        try {
            meta.put("id", id);
            meta.put("title", title);
            meta.put("episode", episode);
            meta.put("audioMode", audioMode);
            meta.put("mediaType", mediaType);
            meta.put("durationMinutes", durationMinutes);
            meta.put("rowNumber", rowNumber);
            meta.put("status", "queued");
            meta.put("percent", 0);
            meta.put("bytesDownloaded", 0L);
            meta.put("totalBytes", 0L);
            meta.put("createdAt", System.currentTimeMillis());
        } catch (Exception ignored) {}
        upsertIndex(meta);
        emitProgress(id, "queued", 0, 0, 0, "");

        executor.execute(() -> {
            File targetDir = new File(getRootDir(), id);
            if (!targetDir.exists()) targetDir.mkdirs();
            long bytesTotal = 0;
            try {
                // Optional cover & subtitle
                if (coverUrl != null && coverUrl.startsWith("http")) {
                    try {
                        byte[] img = fetchBytes(coverUrl, referer, origin, ua);
                        try (FileOutputStream fos = new FileOutputStream(new File(targetDir, "cover.jpg"))) {
                            fos.write(img);
                        }
                        meta.put("coverFile", "cover.jpg");
                    } catch (Exception ignored) {}
                }
                if (subtitleUrl != null && subtitleUrl.startsWith("http")) {
                    try {
                        String ext = subtitleUrl.toLowerCase(Locale.ROOT).contains(".srt") ? "sub.srt" : "sub.vtt";
                        byte[] sub = fetchBytes(subtitleUrl, referer, origin, ua);
                        try (FileOutputStream fos = new FileOutputStream(new File(targetDir, ext))) {
                            fos.write(sub);
                        }
                        meta.put("subFile", ext);
                    } catch (Exception ignored) {}
                }

                meta.put("status", "downloading");
                upsertIndex(meta);

                boolean isHls = streamUrl.toLowerCase(Locale.ROOT).contains("m3u8") || streamUrl.toLowerCase(Locale.ROOT).contains("/proxy");
                if (isHls) {
                    bytesTotal = downloadHls(id, streamUrl, referer, origin, ua, targetDir, cancelled, meta);
                    meta.put("mainFile", "index.m3u8");
                } else {
                    bytesTotal = downloadDirect(id, streamUrl, referer, origin, ua, new File(targetDir, "video.mp4"), cancelled, meta);
                    meta.put("mainFile", "video.mp4");
                }

                if (cancelled.get()) {
                    deleteRecursive(targetDir);
                    removeFromIndex(id);
                    emitProgress(id, "cancelled", 0, 0, 0, "");
                    return;
                }

                meta.put("status", "completed");
                meta.put("percent", 100);
                meta.put("bytesDownloaded", bytesTotal);
                meta.put("totalBytes", bytesTotal);
                upsertIndex(meta);
                emitProgress(id, "completed", 100, bytesTotal, bytesTotal, "");
            } catch (Exception ex) {
                deleteRecursive(targetDir);
                if (cancelled.get()) {
                    removeFromIndex(id);
                    emitProgress(id, "cancelled", 0, 0, 0, "");
                } else {
                    String errMsg = ex.getMessage() != null ? ex.getMessage() : "Download failed";
                    try {
                        meta.put("status", "failed");
                        meta.put("error", errMsg);
                        upsertIndex(meta);
                    } catch (Exception ignored) {}
                    emitProgress(id, "failed", 0, bytesTotal, 0, errMsg);
                }
            } finally {
                cancelFlags.remove(id);
                globalCancelFlags.remove(cancelled);
                if (cancelFlags.isEmpty()) {
                    OfflineDownloadService.stop(getContext());
                }
            }
        });

        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("id", id);
        ret.put("serverBaseUrl", baseUrl);
        call.resolve(ret);
    }

    private long downloadDirect(String id, String url, String referer, String origin, String ua, File outFile, AtomicBoolean cancelled, JSONObject meta) throws Exception {
        HttpURLConnection conn = openConn(url, referer, origin, ua);
        long total = conn.getContentLengthLong();
        long downloaded = 0;
        try (InputStream is = new BufferedInputStream(conn.getInputStream());
             OutputStream os = new BufferedOutputStream(new FileOutputStream(outFile))) {
            byte[] buf = new byte[32768];
            int r;
            int lastPct = -1;
            while ((r = is.read(buf)) != -1) {
                if (cancelled.get()) return downloaded;
                os.write(buf, 0, r);
                downloaded += r;
                int pct = total > 0 ? (int) Math.min(99, (downloaded * 100L) / total) : 0;
                if (pct != lastPct) {
                    lastPct = pct;
                    try {
                        meta.put("percent", pct);
                        meta.put("bytesDownloaded", downloaded);
                        meta.put("totalBytes", total > 0 ? total : downloaded);
                    } catch (Exception ignored) {}
                    emitProgress(id, "downloading", pct, downloaded, total > 0 ? total : downloaded, "");
                }
            }
            os.flush();
        } finally {
            conn.disconnect();
        }
        return downloaded;
    }

    private long downloadHls(String id, String masterUrl, String referer, String origin, String ua, File targetDir, AtomicBoolean cancelled, JSONObject meta) throws Exception {
        String activeUrl = masterUrl;
        String playlist = new String(fetchBytes(activeUrl, referer, origin, ua), StandardCharsets.UTF_8);

        // If master playlist, select highest bandwidth variant
        if (playlist.contains("#EXT-X-STREAM-INF")) {
            String[] lines = playlist.split("\\r?\\n");
            long bestBw = -1;
            String bestUri = null;
            Pattern bwPat = Pattern.compile("BANDWIDTH=(\\d+)");
            for (int i = 0; i < lines.length; i++) {
                String ln = lines[i].trim();
                if (ln.startsWith("#EXT-X-STREAM-INF")) {
                    Matcher m = bwPat.matcher(ln);
                    long bw = m.find() ? Long.parseLong(m.group(1)) : 0;
                    for (int j = i + 1; j < lines.length; j++) {
                        String next = lines[j].trim();
                        if (!next.isEmpty() && !next.startsWith("#")) {
                            if (bw >= bestBw) {
                                bestBw = bw;
                                bestUri = next;
                            }
                            i = j;
                            break;
                        }
                    }
                }
            }
            if (bestUri != null) {
                activeUrl = resolveUrl(activeUrl, bestUri);
                playlist = new String(fetchBytes(activeUrl, referer, origin, ua), StandardCharsets.UTF_8);
            }
        }

        String[] lines = playlist.split("\\r?\\n");
        List<String> segmentUrls = new ArrayList<>();
        for (String ln : lines) {
            String t = ln.trim();
            if (!t.isEmpty() && !t.startsWith("#")) {
                segmentUrls.add(resolveUrl(activeUrl, t));
            }
        }
        if (segmentUrls.isEmpty()) {
            throw new IOException("No media segments found in HLS playlist.");
        }

        StringBuilder rewritten = new StringBuilder();
        int segIdx = 0;
        long totalBytes = 0;
        int totalSegs = segmentUrls.size();
        Pattern uriAttrPat = Pattern.compile("URI=\"([^\"]+)\"");
        File manifestFile = new File(targetDir, "download_manifest.json");
        java.util.Set<Integer> completedSet = java.util.Collections.synchronizedSet(new java.util.HashSet<>());
        if (manifestFile.isFile()) {
            try (FileInputStream fis = new FileInputStream(manifestFile)) {
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                byte[] buf = new byte[4096];
                int r;
                while ((r = fis.read(buf)) != -1) bos.write(buf, 0, r);
                JSONObject mj = new JSONObject(bos.toString("UTF-8"));
                JSONArray doneArr = mj.optJSONArray("completedSegments");
                if (doneArr != null) {
                    for (int k = 0; k < doneArr.length(); k++) {
                        int idxDone = doneArr.optInt(k, -1);
                        File sf = new File(targetDir, String.format(Locale.ROOT, "seg_%05d.ts", idxDone));
                        if (idxDone >= 0 && sf.isFile() && sf.length() > 0) completedSet.add(idxDone);
                    }
                }
            } catch (Exception ignored) {}
        }

        // First pass: rewrite playlist and download keys/init maps
        List<Integer> pendingIdx = new ArrayList<>();
        List<String> pendingUrls = new ArrayList<>();
        for (String ln : lines) {
            if (cancelled.get()) return totalBytes;
            String t = ln.trim();
            if (t.isEmpty()) continue;
            if (t.startsWith("#")) {
                if (t.startsWith("#EXT-X-KEY") || t.startsWith("#EXT-X-MAP")) {
                    Matcher m = uriAttrPat.matcher(t);
                    if (m.find()) {
                        String resUrl = resolveUrl(activeUrl, m.group(1));
                        String localName = t.startsWith("#EXT-X-KEY") ? ("key_" + segIdx + ".bin") : ("init_" + segIdx + ".mp4");
                        File kf = new File(targetDir, localName);
                        if (!kf.isFile() || kf.length() == 0) {
                            byte[] data = fetchBytesWithRetry(resUrl, referer, origin, ua, 3);
                            try (FileOutputStream fos = new FileOutputStream(kf)) { fos.write(data); }
                            totalBytes += data.length;
                        } else {
                            totalBytes += kf.length();
                        }
                        t = t.replace(m.group(1), localName);
                    }
                }
                rewritten.append(t).append("\n");
            } else {
                String localSeg = String.format(Locale.ROOT, "seg_%05d.ts", segIdx);
                rewritten.append(localSeg).append("\n");
                if (completedSet.contains(segIdx)) {
                    totalBytes += new File(targetDir, localSeg).length();
                } else {
                    pendingIdx.add(segIdx);
                    pendingUrls.add(resolveUrl(activeUrl, t));
                }
                segIdx++;
            }
        }

        // Parallel segment pool (6 workers, adaptive backoff on 429/timeout, 3 retries)
        final java.util.concurrent.atomic.AtomicInteger doneCounter = new java.util.concurrent.atomic.AtomicInteger(completedSet.size());
        final java.util.concurrent.atomic.AtomicLong byteCounter = new java.util.concurrent.atomic.AtomicLong(totalBytes);
        final java.util.concurrent.atomic.AtomicInteger cursor = new java.util.concurrent.atomic.AtomicInteger(0);
        final java.util.concurrent.atomic.AtomicBoolean rateLimited = new java.util.concurrent.atomic.AtomicBoolean(false);
        final java.util.concurrent.atomic.AtomicReference<Exception> firstErr = new java.util.concurrent.atomic.AtomicReference<>(null);
        int workers = Math.min(6, Math.max(1, pendingIdx.size()));
        ExecutorService segPool = Executors.newFixedThreadPool(workers);
        java.util.concurrent.CountDownLatch latch = new java.util.concurrent.CountDownLatch(workers);
        final String notifPrefix = "Downloading " + meta.optString("title", "Episode") + " Ep " + meta.optInt("episode", 1) + " • ";

        for (int w = 0; w < workers; w++) {
            final int workerId = w;
            segPool.execute(() -> {
                try {
                    while (!cancelled.get() && firstErr.get() == null) {
                        if (rateLimited.get() && workerId >= 3) {
                            try { Thread.sleep(250); } catch (InterruptedException ie) { break; }
                        }
                        int pos = cursor.getAndIncrement();
                        if (pos >= pendingIdx.size()) break;
                        int sIdx = pendingIdx.get(pos);
                        String sUrl = pendingUrls.get(pos);
                        File outF = new File(targetDir, String.format(Locale.ROOT, "seg_%05d.ts", sIdx));
                        byte[] segBytes;
                        try {
                            segBytes = fetchBytesWithRetry(sUrl, referer, origin, ua, 3);
                        } catch (IOException ex) {
                            if (String.valueOf(ex.getMessage()).contains("429") || String.valueOf(ex.getMessage()).toLowerCase(Locale.ROOT).contains("timeout")) {
                                rateLimited.set(true);
                            }
                            throw ex;
                        }
                        try (FileOutputStream fos = new FileOutputStream(outF)) {
                            fos.write(segBytes);
                        }
                        completedSet.add(sIdx);
                        int finished = doneCounter.incrementAndGet();
                        long bNow = byteCounter.addAndGet(segBytes.length);
                        int pct = (int) Math.min(99, (finished * 100L) / totalSegs);
                        long nowMs = System.currentTimeMillis();
                        if (nowMs - lastEmitMs >= 250 || Math.abs(pct - lastEmitPct) >= 2 || finished == totalSegs) {
                            lastEmitMs = nowMs;
                            lastEmitPct = pct;
                            try {
                                meta.put("percent", pct);
                                meta.put("bytesDownloaded", bNow);
                                meta.put("totalBytes", bNow);
                            } catch (Exception ignored) {}
                            emitProgress(id, "downloading", pct, bNow, bNow, "");
                            OfflineDownloadService.startOrUpdate(getContext(), notifPrefix + pct + "%", pct);
                            synchronized (manifestLock) {
                                try (FileOutputStream mfos = new FileOutputStream(manifestFile)) {
                                    JSONObject mj = new JSONObject();
                                    mj.put("completedSegments", new JSONArray(completedSet));
                                    mj.put("totalSegments", totalSegs);
                                    mfos.write(mj.toString().getBytes(StandardCharsets.UTF_8));
                                } catch (Exception ignored) {}
                            }
                        }
                    }
                } catch (Exception e) {
                    firstErr.compareAndSet(null, e);
                } finally {
                    latch.countDown();
                }
            });
        }
        latch.await();
        segPool.shutdownNow();
        if (firstErr.get() != null && !cancelled.get()) throw firstErr.get();
        totalBytes = byteCounter.get();

        if (!cancelled.get()) {
            try (FileOutputStream fos = new FileOutputStream(new File(targetDir, "index.m3u8"))) {
                fos.write(rewritten.toString().getBytes(StandardCharsets.UTF_8));
            }
            if (manifestFile.exists()) manifestFile.delete();
        }
        return totalBytes;
    }

    private byte[] fetchBytesWithRetry(String url, String referer, String origin, String ua, int retries) throws IOException {
        IOException last = null;
        for (int i = 0; i <= retries; i++) {
            try {
                return fetchBytes(url, referer, origin, ua);
            } catch (IOException ex) {
                last = ex;
            }
        }
        throw last != null ? last : new IOException("Segment download failed");
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        String id = sanitizeId(call.getString("id"));
        AtomicBoolean flag = cancelFlags.get(id);
        if (flag != null) flag.set(true);
        deleteRecursive(new File(getRootDir(), id));
        removeFromIndex(id);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void deleteDownload(PluginCall call) {
        String id = sanitizeId(call.getString("id"));
        AtomicBoolean flag = cancelFlags.get(id);
        if (flag != null) flag.set(true);
        deleteRecursive(new File(getRootDir(), id));
        removeFromIndex(id);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void clearAllDownloads(PluginCall call) {
        for (AtomicBoolean f : cancelFlags.values()) f.set(true);
        deleteRecursive(getRootDir());
        getRootDir().mkdirs();
        synchronized (indexLock) {
            writeIndexLocked(new JSONArray());
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void listDownloads(PluginCall call) {
        String baseUrl = ensureLocalServer();
        JSArray list = new JSArray();
        synchronized (indexLock) {
            JSONArray arr = readIndexLocked();
            for (int i = arr.length() - 1; i >= 0; i--) {
                JSONObject o = arr.optJSONObject(i);
                if (o != null) list.put(decorateItem(o, baseUrl));
            }
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("downloads", list);
        ret.put("totalBytes", dirSize(getRootDir()));
        ret.put("serverBaseUrl", baseUrl);
        call.resolve(ret);
    }

    @PluginMethod
    public void getStorageInfo(PluginCall call) {
        String baseUrl = ensureLocalServer();
        int count;
        synchronized (indexLock) {
            count = readIndexLocked().length();
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("totalBytes", dirSize(getRootDir()));
        ret.put("downloadCount", count);
        ret.put("serverBaseUrl", baseUrl);
        call.resolve(ret);
    }

    @PluginMethod
    public void readFile(PluginCall call) {
        String rawPath = call.getString("path", "").trim();
        if (rawPath.isEmpty()) {
            call.reject("path is required");
            return;
        }
        String rel = rawPath.replace('\\', '/').replaceAll("^/+", "");
        String directory = call.getString("directory", "EXTERNAL").trim().toUpperCase(Locale.ROOT);
        String encoding = call.getString("encoding", "").trim().toLowerCase(Locale.ROOT);
        Context ctx = getContext();
        File extRoot = getRootDir();
        File dataRoot = ctx.getFilesDir();
        List<File[]> candidates = new ArrayList<>();
        if ("DATA".equals(directory)) {
            candidates.add(new File[]{ dataRoot, new File(dataRoot, rel) });
            if (rel.startsWith(DIR_NAME + "/")) {
                candidates.add(new File[]{ extRoot, new File(extRoot, rel.substring(DIR_NAME.length() + 1)) });
            }
        } else {
            if (rel.startsWith(DIR_NAME + "/")) {
                candidates.add(new File[]{ extRoot, new File(extRoot, rel.substring(DIR_NAME.length() + 1)) });
            }
            candidates.add(new File[]{ extRoot, new File(extRoot, rel) });
            candidates.add(new File[]{ dataRoot, new File(dataRoot, rel) });
        }
        File resolved = null;
        for (File[] pair : candidates) {
            try {
                File rootCanon = pair[0].getCanonicalFile();
                File targetCanon = pair[1].getCanonicalFile();
                if (targetCanon.getPath().startsWith(rootCanon.getPath() + File.separator) && targetCanon.isFile()) {
                    resolved = targetCanon;
                    break;
                }
            } catch (IOException ignored) {}
        }
        if (resolved == null) {
            call.reject("File not found: " + rawPath);
            return;
        }
        try (FileInputStream fis = new FileInputStream(resolved);
             ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[32768];
            int r;
            while ((r = fis.read(buf)) != -1) bos.write(buf, 0, r);
            byte[] bytes = bos.toByteArray();
            JSObject ret = new JSObject();
            if ("utf8".equals(encoding) || "utf-8".equals(encoding)) {
                ret.put("data", new String(bytes, StandardCharsets.UTF_8));
            } else {
                ret.put("data", Base64.encodeToString(bytes, Base64.NO_WRAP));
            }
            call.resolve(ret);
        } catch (IOException ex) {
            call.reject("Failed reading file: " + (ex.getMessage() != null ? ex.getMessage() : rawPath));
        }
    }
}
