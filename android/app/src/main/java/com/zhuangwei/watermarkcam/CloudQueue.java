package com.zhuangwei.watermarkcam;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.spec.KeySpec;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;

/**
 * 云端：配置、上传队列、账号。
 *
 * 设计要点：
 *  - 队列落在应用私有目录（filesDir/upload_queue），不出现在相册，传完即删；
 *  - 队列在原生线程串行跑，不依赖网页存活，切后台/锁屏也能续传；
 *  - 失败按 15s→30s→60s→…→10min 退避重试，最多 8 次后停在队列里等手动重试；
 *  - 账号记录存成桶里的 JSON 对象，密码 PBKDF2-HMAC-SHA256 加盐，不存明文。
 */
public class CloudQueue {

    private static final String PREF = "zw_cloud";
    private static final String K_CFG = "cfg";
    private static final String K_SESSION = "session";
    private static final String AUTH_DIR = "_auth/users";
    private static final int PBKDF2_ITER = 120000;
    private static final int MAX_TRIES = 8;

    private final MainActivity app;
    private final File dir;
    private final SharedPreferences sp;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final AtomicBoolean busy = new AtomicBoolean(false);
    private final Handler main = new Handler(Looper.getMainLooper());
    private final SecureRandom rnd = new SecureRandom();
    private volatile boolean scheduled = false;

    CloudQueue(MainActivity app) {
        this.app = app;
        this.sp = app.getSharedPreferences(PREF, Context.MODE_PRIVATE);
        this.dir = new File(app.getFilesDir(), "upload_queue");
        if (!dir.exists()) dir.mkdirs();
        worker.execute(this::cleanup);
    }

    /**
     * 启动清理。应用被杀时可能留下半截录像分片，或者 bin 在、meta 没写成，
     * 这些垃圾不清会一直占着私有目录，用户还看不见。
     */
    private void cleanup() {
        try {
            File[] fs = dir.listFiles();
            if (fs != null) {
                long cut = System.currentTimeMillis() - 24 * 3600 * 1000L;
                for (File f : fs) {
                    String n = f.getName();
                    if (n.endsWith(".part") && f.lastModified() < cut) f.delete();
                    else if (n.endsWith(".bin")) {
                        String id = n.substring(0, n.length() - 4);
                        if (!new File(dir, id + ".json").isFile()) f.delete();
                    } else if (n.endsWith(".json")) {
                        String id = n.substring(0, n.length() - 5);
                        if (!new File(dir, id + ".bin").isFile()) f.delete();
                    }
                }
            }
            File cache = new File(app.getFilesDir(), "thumb_cache");
            File[] cs = cache.listFiles();
            if (cs != null && cs.length > 300) {
                for (File f : cs) f.delete();
            }
        } catch (Exception ignored) { }
    }

    // ================= 配置 =================

    private JSONObject cfg() {
        try {
            return new JSONObject(sp.getString(K_CFG, "{}"));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    void setConfig(String json) {
        try {
            JSONObject in = new JSONObject(json == null ? "{}" : json);
            JSONObject out = cfg();
            for (String k : new String[]{"endpoint", "region", "bucket", "ak", "sk", "prefix", "publicBase"}) {
                if (in.has(k)) out.put(k, in.optString(k, "").trim());
            }
            if (in.has("onlyWifi")) out.put("onlyWifi", in.optBoolean("onlyWifi"));
            sp.edit().putString(K_CFG, out.toString()).apply();
        } catch (Exception ignored) { }
    }

    private boolean configured() {
        JSONObject c = cfg();
        return !c.optString("endpoint").isEmpty()
                && !c.optString("bucket").isEmpty()
                && !c.optString("ak").isEmpty()
                && !c.optString("sk").isEmpty();
    }

    // ================= 上传 =================

    void enqueue(String base64, String name, String mime, String metaJson) {
        if (!configured()) { emit("{\"t\":\"fail\",\"msg\":\"未配置云端\"}"); return; }
        try {
            byte[] data = Base64.decode(base64, Base64.DEFAULT);
            String id = System.currentTimeMillis() + "-" + Integer.toHexString(rnd.nextInt(0xFFFF));
            File bin = new File(dir, id + ".bin");
            try (FileOutputStream o = new FileOutputStream(bin)) { o.write(data); }
            registerQueueItem(id, bin, name, mime, metaJson);
        } catch (Exception e) {
            emit("{\"t\":\"fail\",\"msg\":\"" + esc("入队失败：" + e.getMessage()) + "\"}");
        }
    }

    /** 把已经落盘的文件登记进队列（录像分片走这条路，不经过 base64）。 */
    private void enqueueFile(File src, String name, String mime) {
        if (!configured()) { emit("{\"t\":\"fail\",\"msg\":\"未配置云端\"}"); return; }
        try {
            String id = System.currentTimeMillis() + "-" + Integer.toHexString(rnd.nextInt(0xFFFF));
            File bin = new File(dir, id + ".bin");
            if (!src.renameTo(bin)) {
                // 跨目录/占用时退回复制
                try (java.io.FileInputStream in = new java.io.FileInputStream(src);
                     FileOutputStream o = new FileOutputStream(bin)) {
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    while ((n = in.read(buf)) > 0) o.write(buf, 0, n);
                }
                src.delete();
            }
            registerQueueItem(id, bin, name, mime, null);
        } catch (Exception e) {
            emit("{\"t\":\"fail\",\"msg\":\"" + esc("入队失败：" + e.getMessage()) + "\"}");
        }
    }

    private void registerQueueItem(String id, File bin, String name, String mime, String metaJson) throws Exception {
        JSONObject meta = new JSONObject();
        meta.put("id", id);
        meta.put("name", name);
        meta.put("mime", mime);
        meta.put("key", buildKey(name));
        meta.put("tries", 0);
        meta.put("nextAt", 0);
        meta.put("created", System.currentTimeMillis());
        meta.put("size", bin.length());
        String tk = buildTeamKey(name);
        if (!tk.isEmpty()) meta.put("teamKey", tk);
        if (metaJson != null) meta.put("extra", metaJson);
        writeMeta(id, meta);

        emit("{\"t\":\"queued\",\"id\":\"" + id + "\",\"name\":\"" + esc(name)
                + "\",\"size\":" + bin.length() + ",\"pending\":" + pending() + "}");
        kick(0);
    }

    private String buildKey(String name) {
        JSONObject c = cfg();
        String prefix = S3Client.trimSlash(c.optString("prefix", ""));
        String user = sessionUser();
        SimpleDateFormat f = new SimpleDateFormat("yyyyMMdd", Locale.US);
        StringBuilder sb = new StringBuilder();
        if (!prefix.isEmpty()) sb.append(prefix).append('/');
        if (!user.isEmpty()) sb.append(user).append('/');
        sb.append(f.format(new Date())).append('/').append(name);
        return sb.toString();
    }

    /**
     * 开了「同步到团队」时，同一张照片再往团队目录写一份。
     * 团队共享靠目录约定实现：_team/&lt;团队码&gt;/日期/文件名，成员都能列举到。
     */
    private String buildTeamKey(String name) {
        JSONObject t = team();
        if (!t.optBoolean("sync", false)) return "";
        String code = t.optString("code", "");
        if (code.isEmpty()) return "";
        JSONObject c = cfg();
        String prefix = S3Client.trimSlash(c.optString("prefix", ""));
        SimpleDateFormat f = new SimpleDateFormat("yyyyMMdd", Locale.US);
        StringBuilder sb = new StringBuilder();
        if (!prefix.isEmpty()) sb.append(prefix).append('/');
        sb.append("_team/").append(code).append('/');
        sb.append(f.format(new Date())).append('/').append(name);
        return sb.toString();
    }

    int pending() {
        File[] fs = dir.listFiles((d, n) -> n.endsWith(".json"));
        return fs == null ? 0 : fs.length;
    }

    void retryNow() {
        File[] fs = dir.listFiles((d, n) -> n.endsWith(".json"));
        if (fs != null) {
            for (File f : fs) {
                try {
                    JSONObject m = new JSONObject(read(f));
                    m.put("tries", 0);
                    m.put("nextAt", 0);
                    writeMeta(m.optString("id"), m);
                } catch (Exception ignored) { }
            }
        }
        kick(0);
    }

    private void kick(long delayMs) {
        if (scheduled) return;
        scheduled = true;
        main.postDelayed(() -> {
            scheduled = false;
            if (busy.getAndSet(true)) return;
            worker.execute(() -> {
                try { drain(); } catch (Exception ignored) { } finally { busy.set(false); }
            });
        }, delayMs);
    }

    /** 串行处理队列，遇到失败就按退避时间安排下一次。 */
    private void drain() {
        if (!configured()) return;
        JSONObject c = cfg();
        if (c.optBoolean("onlyWifi") && !onWifi()) { kick(60_000); return; }

        File[] metas = dir.listFiles((d, n) -> n.endsWith(".json"));
        if (metas == null || metas.length == 0) return;
        Arrays.sort(metas, (a, b) -> a.getName().compareTo(b.getName()));

        long now = System.currentTimeMillis();
        long waitUntil = Long.MAX_VALUE;

        for (File mf : metas) {
            JSONObject m;
            try { m = new JSONObject(read(mf)); } catch (Exception e) { mf.delete(); continue; }

            long nextAt = m.optLong("nextAt", 0);
            if (nextAt > now) { waitUntil = Math.min(waitUntil, nextAt); continue; }

            String id = m.optString("id");
            File bin = new File(dir, id + ".bin");
            if (!bin.isFile()) { mf.delete(); continue; }

            int tries = m.optInt("tries", 0);
            if (tries >= MAX_TRIES) { waitUntil = Math.min(waitUntil, now + 600_000); continue; }

            final int[] lastPct = {-1};
            S3Client.Result r = S3Client.putFile(
                    c.optString("endpoint"), c.optString("region", "eu"), c.optString("bucket"),
                    c.optString("ak"), c.optString("sk"), m.optString("key"),
                    bin, m.optString("mime", "application/octet-stream"), c.optString("publicBase"),
                    pct -> {
                        // 只在跨 5% 时上报，避免几十个事件把 JS 线程刷满
                        if (pct / 5 != lastPct[0]) {
                            lastPct[0] = pct / 5;
                            emit("{\"t\":\"progress\",\"id\":\"" + id + "\",\"pct\":" + pct
                                    + ",\"pending\":" + pending() + "}");
                        }
                    });

            if (r.ok) {
                // 团队共享副本：个人归档已经成功，这份失败只记日志，不能让整条队列卡住
                String tk = m.optString("teamKey", "");
                if (!tk.isEmpty()) {
                    S3Client.putFile(c.optString("endpoint"), c.optString("region", "eu"),
                            c.optString("bucket"), c.optString("ak"), c.optString("sk"), tk,
                            bin, m.optString("mime", "application/octet-stream"), null, null);
                }
                bin.delete();
                mf.delete();
                emit("{\"t\":\"done\",\"id\":\"" + id + "\",\"name\":\"" + esc(m.optString("name"))
                        + "\",\"url\":\"" + esc(r.url == null ? "" : r.url)
                        + "\",\"pending\":" + pending() + "}");
            } else {
                tries++;
                long backoff = Math.min(600_000L, 15_000L * (1L << Math.min(tries - 1, 6)));
                try {
                    m.put("tries", tries);
                    m.put("lastError", r.message);
                    m.put("nextAt", System.currentTimeMillis() + backoff);
                    writeMeta(id, m);
                } catch (Exception ignored) { }
                emit("{\"t\":\"fail\",\"id\":\"" + id + "\",\"name\":\"" + esc(m.optString("name"))
                        + "\",\"msg\":\"" + esc(r.message) + "\",\"tries\":" + tries
                        + ",\"pending\":" + pending() + "}");
                // 密钥/权限这类硬错误重试也没用，别再空转
                if (r.code == 401 || r.code == 403) { kick(600_000); return; }
                waitUntil = Math.min(waitUntil, m.optLong("nextAt", System.currentTimeMillis() + backoff));
                break;   // 网络类错误先停，避免整队连环超时
            }
        }

        if (waitUntil != Long.MAX_VALUE) {
            kick(Math.max(5_000L, Math.min(waitUntil - System.currentTimeMillis(), 600_000L)));
        }
    }

    private boolean onWifi() {
        try {
            ConnectivityManager cm = (ConnectivityManager) app.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return true;            // 拿不到服务就别卡着不传
            Network n = cm.getActiveNetwork();
            if (n == null) return false;            // 确实没网，等下次
            NetworkCapabilities cap = cm.getNetworkCapabilities(n);
            return cap != null && cap.hasTransport(NetworkCapabilities.TRANSPORT_WIFI);
        } catch (Exception e) {
            return true;   // 读不到网络类型时放行，宁可多花点流量也别让照片永远传不上去
        }
    }

    // ================= 连通性自检 =================

    void test() {
        worker.execute(() -> {
            JSONObject c = cfg();
            S3Client.Result r = S3Client.test(c.optString("endpoint"), c.optString("region", "eu"),
                    c.optString("bucket"), c.optString("ak"), c.optString("sk"), c.optString("prefix"));
            emit("{\"t\":\"test\",\"ok\":" + r.ok + ",\"msg\":\"" + esc(r.ok ? "连接正常" : r.message) + "\"}");
        });
    }

    // ================= 账号 =================

    JSONObject session() {
        try { return new JSONObject(sp.getString(K_SESSION, "{}")); }
        catch (Exception e) { return new JSONObject(); }
    }

    String sessionUser() { return session().optString("uid", ""); }

    String sessionJson() {
        JSONObject s = session();
        if (s.optString("uid").isEmpty()) return "{\"ok\":false}";
        return "{\"ok\":true,\"uid\":\"" + esc(s.optString("uid"))
                + "\",\"name\":\"" + esc(s.optString("name")) + "\"}";
    }

    void logout() { sp.edit().remove(K_SESSION).apply(); }

    void register(String uid, String name, String pass) {
        worker.execute(() -> {
            try {
                if (!configured()) { authFail("register", "请先在设置里配置云端存储"); return; }
                if (!validUid(uid)) { authFail("register", "工号需为 3–24 位字母、数字或下划线"); return; }
                if (pass == null || pass.length() < 6) { authFail("register", "密码至少 6 位"); return; }

                String key = AUTH_DIR + "/" + sha256Hex(uid.toLowerCase(Locale.US)) + ".json";
                JSONObject c = cfg();
                S3Client.Result exist = S3Client.getText(c.optString("endpoint"), c.optString("region", "eu"),
                        c.optString("bucket"), c.optString("ak"), c.optString("sk"), key);
                if (exist.ok) { authFail("register", "该工号已注册，请直接登录"); return; }

                byte[] salt = new byte[16];
                rnd.nextBytes(salt);
                byte[] hash = pbkdf2(pass, salt, PBKDF2_ITER);

                JSONObject u = new JSONObject();
                u.put("uid", uid);
                u.put("name", name == null || name.trim().isEmpty() ? uid : name.trim());
                u.put("salt", b64(salt));
                u.put("hash", b64(hash));
                u.put("iter", PBKDF2_ITER);
                u.put("created", System.currentTimeMillis());

                S3Client.Result r = S3Client.putBytes(c.optString("endpoint"), c.optString("region", "eu"),
                        c.optString("bucket"), c.optString("ak"), c.optString("sk"), key,
                        u.toString().getBytes(StandardCharsets.UTF_8), "application/json", null);
                if (!r.ok) { authFail("register", r.message); return; }

                saveSession(uid, u.optString("name"));
                authOk("register", uid, u.optString("name"));
            } catch (Exception e) {
                authFail("register", "注册失败：" + e.getMessage());
            }
        });
    }

    void login(String uid, String pass) {
        worker.execute(() -> {
            try {
                if (!configured()) { authFail("login", "请先在设置里配置云端存储"); return; }
                String key = AUTH_DIR + "/" + sha256Hex(uid.toLowerCase(Locale.US)) + ".json";
                JSONObject c = cfg();
                S3Client.Result r = S3Client.getText(c.optString("endpoint"), c.optString("region", "eu"),
                        c.optString("bucket"), c.optString("ak"), c.optString("sk"), key);
                if (r.code == 404) { authFail("login", "工号未注册"); return; }
                if (!r.ok) { authFail("login", r.message); return; }

                JSONObject u = new JSONObject(r.body);
                byte[] salt = Base64.decode(u.optString("salt"), Base64.DEFAULT);
                int iter = u.optInt("iter", PBKDF2_ITER);
                byte[] expect = Base64.decode(u.optString("hash"), Base64.DEFAULT);
                byte[] got = pbkdf2(pass, salt, iter);
                if (!MessageDigest.isEqual(expect, got)) { authFail("login", "密码不对"); return; }

                saveSession(u.optString("uid"), u.optString("name"));
                authOk("login", u.optString("uid"), u.optString("name"));
            } catch (Exception e) {
                authFail("login", "登录失败：" + e.getMessage());
            }
        });
    }

    private void saveSession(String uid, String name) {
        try {
            JSONObject s = new JSONObject();
            s.put("uid", uid);
            s.put("name", name);
            s.put("at", System.currentTimeMillis());
            sp.edit().putString(K_SESSION, s.toString()).apply();
        } catch (Exception ignored) { }
    }

    private void authOk(String op, String uid, String name) {
        emit("{\"t\":\"auth\",\"op\":\"" + op + "\",\"ok\":true,\"uid\":\"" + esc(uid)
                + "\",\"name\":\"" + esc(name) + "\"}");
    }

    private void authFail(String op, String msg) {
        emit("{\"t\":\"auth\",\"op\":\"" + op + "\",\"ok\":false,\"msg\":\"" + esc(msg) + "\"}");
    }

    private static boolean validUid(String s) {
        return s != null && s.matches("[A-Za-z0-9_]{3,24}");
    }

    private static byte[] pbkdf2(String pass, byte[] salt, int iter) throws Exception {
        KeySpec spec = new PBEKeySpec(pass.toCharArray(), salt, iter, 256);
        return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded();
    }

    // ================= 工具 =================

    private void emit(String json) {
        main.post(() -> app.evalJs("window.__cloudEvent&&window.__cloudEvent(" + json + ")"));
    }

    private String read(File f) throws IOException {
        byte[] buf = new byte[(int) f.length()];
        try (java.io.FileInputStream in = new java.io.FileInputStream(f)) {
            int off = 0, n;
            while (off < buf.length && (n = in.read(buf, off, buf.length - off)) > 0) off += n;
        }
        return new String(buf, StandardCharsets.UTF_8);
    }

    private void writeMeta(String id, JSONObject m) {
        try (FileOutputStream o = new FileOutputStream(new File(dir, id + ".json"))) {
            o.write(m.toString().getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) { }
    }

    private static String b64(byte[] b) { return Base64.encodeToString(b, Base64.NO_WRAP); }

    private static String sha256Hex(String s) throws Exception {
        return S3Client.sha256Hex(s.getBytes(StandardCharsets.UTF_8));
    }

    private static String esc(String s) {
        if (s == null) return "";
        StringBuilder sb = new StringBuilder();
        for (char c : s.toCharArray()) {
            switch (c) {
                case '"': sb.append("\\\""); break;
                case '\\': sb.append("\\\\"); break;
                case '\n': sb.append("\\n"); break;
                case '\r': sb.append("\\r"); break;
                case '\t': sb.append("\\t"); break;
                default:
                    if (c < 0x20) sb.append(String.format("\\u%04x", (int) c));
                    else sb.append(c);
            }
        }
        return sb.toString();
    }

    // ================= 云端相册 =================

    /** 当前用户的照片目录前缀。 */
    private String userPrefix() {
        JSONObject c = cfg();
        String prefix = S3Client.trimSlash(c.optString("prefix", ""));
        String user = sessionUser();
        StringBuilder sb = new StringBuilder();
        if (!prefix.isEmpty()) sb.append(prefix).append('/');
        if (!user.isEmpty()) sb.append(user).append('/');
        return sb.toString();
    }

    /** 列举云端照片，token 为空取第一页。 */
    void listPhotos(String token, int max) {
        worker.execute(() -> {
            JSONObject c = cfg();
            if (!configured()) { emit("{\"t\":\"list\",\"ok\":false,\"msg\":\"未配置云端\"}"); return; }
            if (sessionUser().isEmpty()) { emit("{\"t\":\"list\",\"ok\":false,\"msg\":\"未登录\"}"); return; }

            S3Client.Listing ls = S3Client.list(c.optString("endpoint"), c.optString("region", "eu"),
                    c.optString("bucket"), c.optString("ak"), c.optString("sk"),
                    userPrefix(), token == null ? "" : token, max <= 0 ? 100 : max);
            if (!ls.ok) {
                emit("{\"t\":\"list\",\"ok\":false,\"msg\":\"" + esc(ls.message) + "\"}");
                return;
            }

            StringBuilder arr = new StringBuilder();
            for (S3Client.Item it : ls.items) {
                String name = it.key.substring(it.key.lastIndexOf('/') + 1);
                String url = S3Client.presignGet(c.optString("endpoint"), c.optString("region", "eu"),
                        c.optString("bucket"), c.optString("ak"), c.optString("sk"), it.key, 3600);
                if (arr.length() > 0) arr.append(',');
                arr.append("{\"key\":\"").append(esc(it.key)).append('"')
                        .append(",\"name\":\"").append(esc(name)).append('"')
                        .append(",\"size\":").append(it.size)
                        .append(",\"time\":\"").append(esc(fmtTime(it.lastModified))).append('"')
                        .append(",\"url\":\"").append(esc(url == null ? "" : url)).append("\"}");
            }
            emit("{\"t\":\"list\",\"ok\":true,\"items\":[" + arr + "],\"next\":\""
                    + esc(ls.nextToken == null ? "" : ls.nextToken) + "\",\"more\":" + ls.truncated + "}");
        });
    }

    /**
     * 生成缩略图。原图动辄 1–2MB，一屏几十张全塞进 WebView 会直接把内存吃满，
     * 所以由原生下载、降采样、压成小图，并按 key 缓存在私有目录，二次打开秒出。
     */
    void thumb(String key) {
        worker.execute(() -> {
            try {
                if (key == null || key.isEmpty()) return;
                File cacheDir = new File(app.getFilesDir(), "thumb_cache");
                if (!cacheDir.exists()) cacheDir.mkdirs();
                String cacheName = S3Client.sha256Hex(key.getBytes(StandardCharsets.UTF_8)).substring(0, 24) + ".jpg";
                File cached = new File(cacheDir, cacheName);

                if (cached.isFile() && cached.length() > 0) {
                    emit("{\"t\":\"thumb\",\"key\":\"" + esc(key) + "\",\"data\":\""
                            + Base64.encodeToString(readBytes(cached), Base64.NO_WRAP) + "\"}");
                    return;
                }
                if (isVideo(key)) {
                    emit("{\"t\":\"thumb\",\"key\":\"" + esc(key) + "\",\"data\":\"\"}");
                    return;
                }

                JSONObject c = cfg();
                File tmp = new File(cacheDir, "tmp_" + System.currentTimeMillis() + ".bin");
                S3Client.Result r = S3Client.getToFile(c.optString("endpoint"), c.optString("region", "eu"),
                        c.optString("bucket"), c.optString("ak"), c.optString("sk"), key, tmp);
                if (!r.ok) { tmp.delete(); emit("{\"t\":\"thumb\",\"key\":\"" + esc(key) + "\",\"data\":\"\"}"); return; }

                android.graphics.BitmapFactory.Options probe = new android.graphics.BitmapFactory.Options();
                probe.inJustDecodeBounds = true;
                android.graphics.BitmapFactory.decodeFile(tmp.getAbsolutePath(), probe);
                int sample = 1;
                int longest = Math.max(probe.outWidth, probe.outHeight);
                while (longest / sample > 480) sample *= 2;

                android.graphics.BitmapFactory.Options opt = new android.graphics.BitmapFactory.Options();
                opt.inSampleSize = sample;
                android.graphics.Bitmap bmp = android.graphics.BitmapFactory.decodeFile(tmp.getAbsolutePath(), opt);
                tmp.delete();
                if (bmp == null) { emit("{\"t\":\"thumb\",\"key\":\"" + esc(key) + "\",\"data\":\"\"}"); return; }

                int w = bmp.getWidth(), h = bmp.getHeight();
                int target = 320;
                if (Math.max(w, h) > target) {
                    float s = target / (float) Math.max(w, h);
                    android.graphics.Bitmap scaled = android.graphics.Bitmap.createScaledBitmap(
                            bmp, Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s)), true);
                    if (scaled != bmp) bmp.recycle();
                    bmp = scaled;
                }
                try (FileOutputStream o = new FileOutputStream(cached)) {
                    bmp.compress(android.graphics.Bitmap.CompressFormat.JPEG, 72, o);
                }
                byte[] out = readBytes(cached);
                bmp.recycle();
                emit("{\"t\":\"thumb\",\"key\":\"" + esc(key) + "\",\"data\":\""
                        + Base64.encodeToString(out, Base64.NO_WRAP) + "\"}");
            } catch (Exception e) {
                emit("{\"t\":\"thumb\",\"key\":\"" + esc(key == null ? "" : key) + "\",\"data\":\"\"}");
            }
        });
    }

    private static String videoMime(String key) {
        String k = key == null ? "" : key.toLowerCase(Locale.US);
        if (k.endsWith(".webm")) return "video/webm";
        if (k.endsWith(".3gp")) return "video/3gpp";
        return "video/mp4";
    }

    private static boolean isVideo(String key) {
        String k = key.toLowerCase(Locale.US);
        return k.endsWith(".mp4") || k.endsWith(".webm") || k.endsWith(".mov") || k.endsWith(".3gp");
    }

    /** 删除云端对象。 */
    void deleteObject(String key) {
        worker.execute(() -> {
            JSONObject c = cfg();
            S3Client.Result r = S3Client.delete(c.optString("endpoint"), c.optString("region", "eu"),
                    c.optString("bucket"), c.optString("ak"), c.optString("sk"), key);
            if (r.ok) {
                try {
                    File cacheDir = new File(app.getFilesDir(), "thumb_cache");
                    String n = S3Client.sha256Hex(key.getBytes(StandardCharsets.UTF_8)).substring(0, 24) + ".jpg";
                    new File(cacheDir, n).delete();
                } catch (Exception ignored) { }
            }
            emit("{\"t\":\"deleted\",\"key\":\"" + esc(key) + "\",\"ok\":" + r.ok
                    + ",\"msg\":\"" + esc(r.ok ? "已删除" : r.message) + "\"}");
        });
    }

    /** 把云端原图存回手机相册。 */
    void saveToGallery(String key, String name) {
        worker.execute(() -> {
            try {
                JSONObject c = cfg();
                File tmp = new File(app.getCacheDir(), "dl_" + System.currentTimeMillis() + ".bin");
                S3Client.Result r = S3Client.getToFile(c.optString("endpoint"), c.optString("region", "eu"),
                        c.optString("bucket"), c.optString("ak"), c.optString("sk"), key, tmp);
                if (!r.ok) {
                    tmp.delete();
                    emit("{\"t\":\"saved\",\"ok\":false,\"msg\":\"" + esc(r.message) + "\"}");
                    return;
                }
                byte[] d = readBytes(tmp);
                tmp.delete();
                boolean ok = app.saveToGallery(d, name, isVideo(key) ? videoMime(key) : "image/jpeg");
                emit("{\"t\":\"saved\",\"ok\":" + ok + "}");
            } catch (Exception e) {
                emit("{\"t\":\"saved\",\"ok\":false,\"msg\":\"" + esc(e.getMessage()) + "\"}");
            }
        });
    }

    /** 取一个 1 小时有效的原图直链（用于分享/查看大图）。 */
    void photoUrl(String key) {
        worker.execute(() -> {
            JSONObject c = cfg();
            String url = S3Client.presignGet(c.optString("endpoint"), c.optString("region", "eu"),
                    c.optString("bucket"), c.optString("ak"), c.optString("sk"), key, 3600);
            emit("{\"t\":\"url\",\"key\":\"" + esc(key) + "\",\"url\":\"" + esc(url == null ? "" : url) + "\"}");
        });
    }

    /** 队列详情：待传/失败明细。 */
    void queueDetail() {
        File[] fs = dir.listFiles((d, n) -> n.endsWith(".json"));
        StringBuilder arr = new StringBuilder();
        int total = 0;
        if (fs != null) {
            Arrays.sort(fs, (a, b) -> a.getName().compareTo(b.getName()));
            for (File f : fs) {
                try {
                    JSONObject m = new JSONObject(read(f));
                    File bin = new File(dir, m.optString("id") + ".bin");
                    if (arr.length() > 0) arr.append(',');
                    arr.append("{\"id\":\"").append(esc(m.optString("id"))).append('"')
                            .append(",\"name\":\"").append(esc(m.optString("name"))).append('"')
                            .append(",\"size\":").append(bin.isFile() ? bin.length() : 0)
                            .append(",\"tries\":").append(m.optInt("tries", 0))
                            .append(",\"err\":\"").append(esc(m.optString("lastError", ""))).append("\"}");
                    total++;
                } catch (Exception ignored) { }
            }
        }
        emit("{\"t\":\"queue\",\"items\":[" + arr + "],\"total\":" + total + "}");
    }

    /** 丢弃队列里的某一项（连同临时文件）。 */
    void dropItem(String id) {
        if (id == null || id.isEmpty()) return;
        new File(dir, id + ".json").delete();
        new File(dir, id + ".bin").delete();
        emit("{\"t\":\"dropped\",\"id\":\"" + esc(id) + "\",\"pending\":" + pending() + "}");
    }

    void retryItem(String id) {
        try {
            JSONObject m = new JSONObject(read(new File(dir, id + ".json")));
            m.put("tries", 0);
            m.put("nextAt", 0);
            writeMeta(id, m);
        } catch (Exception ignored) { }
        kick(0);
        emit("{\"t\":\"retrying\",\"id\":\"" + esc(id) + "\"}");
    }

    // ================= 账号安全 =================

    private String userKey(String uid) throws Exception {
        return AUTH_DIR + "/" + sha256Hex(uid.toLowerCase(Locale.US)) + ".json";
    }

    private JSONObject fetchUser(String uid) throws Exception {
        JSONObject c = cfg();
        S3Client.Result r = S3Client.getText(c.optString("endpoint"), c.optString("region", "eu"),
                c.optString("bucket"), c.optString("ak"), c.optString("sk"), userKey(uid));
        if (!r.ok) return null;
        return new JSONObject(r.body);
    }

    private boolean putUser(JSONObject u) {
        try {
            JSONObject c = cfg();
            S3Client.Result r = S3Client.putBytes(c.optString("endpoint"), c.optString("region", "eu"),
                    c.optString("bucket"), c.optString("ak"), c.optString("sk"),
                    userKey(u.optString("uid")), u.toString().getBytes(StandardCharsets.UTF_8),
                    "application/json", null);
            return r.ok;
        } catch (Exception e) {
            return false;
        }
    }

    /** 改密码：必须验证旧密码。 */
    void changePassword(String oldPass, String newPass) {
        worker.execute(() -> {
            try {
                String uid = sessionUser();
                if (uid.isEmpty()) { authFail("chpass", "未登录"); return; }
                if (newPass == null || newPass.length() < 6) { authFail("chpass", "新密码至少 6 位"); return; }
                JSONObject u = fetchUser(uid);
                if (u == null) { authFail("chpass", "账号记录读取失败"); return; }

                byte[] salt = Base64.decode(u.optString("salt"), Base64.DEFAULT);
                int iter = u.optInt("iter", PBKDF2_ITER);
                if (!MessageDigest.isEqual(Base64.decode(u.optString("hash"), Base64.DEFAULT),
                        pbkdf2(oldPass, salt, iter))) {
                    authFail("chpass", "原密码不对");
                    return;
                }
                byte[] ns = new byte[16];
                rnd.nextBytes(ns);
                u.put("salt", b64(ns));
                u.put("hash", b64(pbkdf2(newPass, ns, PBKDF2_ITER)));
                u.put("iter", PBKDF2_ITER);
                u.put("updated", System.currentTimeMillis());
                if (!putUser(u)) { authFail("chpass", "写入失败，检查网络"); return; }
                authOk("chpass", uid, u.optString("name"));
            } catch (Exception e) {
                authFail("chpass", "修改失败：" + e.getMessage());
            }
        });
    }

    /** 设置/更新重置码（忘记密码时凭它重设）。 */
    void setRecovery(String code) {
        worker.execute(() -> {
            try {
                String uid = sessionUser();
                if (uid.isEmpty()) { authFail("recovery", "未登录"); return; }
                if (code == null || !code.matches("\\d{6}")) { authFail("recovery", "重置码需为 6 位数字"); return; }
                JSONObject u = fetchUser(uid);
                if (u == null) { authFail("recovery", "账号记录读取失败"); return; }
                byte[] s = new byte[16];
                rnd.nextBytes(s);
                u.put("recSalt", b64(s));
                u.put("recHash", b64(pbkdf2(code, s, 60000)));
                u.put("recIter", 60000);
                if (!putUser(u)) { authFail("recovery", "写入失败，检查网络"); return; }
                authOk("recovery", uid, "重置码已设置");
            } catch (Exception e) {
                authFail("recovery", "设置失败：" + e.getMessage());
            }
        });
    }

    /** 用重置码重设密码。 */
    void resetPassword(String uid, String code, String newPass) {
        worker.execute(() -> {
            try {
                if (!configured()) { authFail("reset", "请先配置云端存储"); return; }
                if (newPass == null || newPass.length() < 6) { authFail("reset", "新密码至少 6 位"); return; }
                JSONObject u = fetchUser(uid);
                if (u == null) { authFail("reset", "工号未注册"); return; }
                if (!u.has("recHash")) { authFail("reset", "该账号未设置重置码，请联系管理员"); return; }
                byte[] s = Base64.decode(u.optString("recSalt"), Base64.DEFAULT);
                int iter = u.optInt("recIter", 60000);
                if (!MessageDigest.isEqual(Base64.decode(u.optString("recHash"), Base64.DEFAULT),
                        pbkdf2(code, s, iter))) {
                    authFail("reset", "重置码不对");
                    return;
                }
                byte[] ns = new byte[16];
                rnd.nextBytes(ns);
                u.put("salt", b64(ns));
                u.put("hash", b64(pbkdf2(newPass, ns, PBKDF2_ITER)));
                u.put("iter", PBKDF2_ITER);
                if (!putUser(u)) { authFail("reset", "写入失败，检查网络"); return; }
                authOk("reset", uid, "密码已重设，请用新密码登录");
            } catch (Exception e) {
                authFail("reset", "重设失败：" + e.getMessage());
            }
        });
    }

    /** 账号详情（是否已设重置码等）。 */
    void accountInfo() {
        worker.execute(() -> {
            try {
                String uid = sessionUser();
                if (uid.isEmpty()) { emit("{\"t\":\"acct\",\"ok\":false}"); return; }
                JSONObject u = fetchUser(uid);
                if (u == null) { emit("{\"t\":\"acct\",\"ok\":false,\"msg\":\"账号记录读取失败\"}"); return; }
                emit("{\"t\":\"acct\",\"ok\":true,\"uid\":\"" + esc(u.optString("uid"))
                        + "\",\"name\":\"" + esc(u.optString("name"))
                        + "\",\"created\":" + u.optLong("created", 0)
                        + ",\"team\":\"" + esc(team().optString("code", ""))
                        + "\",\"hasRec\":" + u.has("recHash") + "}");
            } catch (Exception e) {
                emit("{\"t\":\"acct\",\"ok\":false,\"msg\":\"" + esc(e.getMessage()) + "\"}");
            }
        });
    }

    // ================= 团队 =================

    private static final String K_TEAM = "team";
    private static final String TEAM_DIR = "_teams";
    private static final String CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

    /** 本机记的团队（团队码 + 是否同步）。成员名单以云端记录为准。 */
    JSONObject team() {
        try { return new JSONObject(sp.getString(K_TEAM, "{}")); }
        catch (Exception e) { return new JSONObject(); }
    }

    private void saveTeam(String code, String name, boolean sync) {
        try {
            JSONObject t = new JSONObject();
            t.put("code", code);
            t.put("name", name);
            t.put("sync", sync);
            sp.edit().putString(K_TEAM, t.toString()).apply();
        } catch (Exception ignored) { }
    }

    private static String teamObjectKey(String code) {
        return TEAM_DIR + "/" + code + ".json";
    }

    private String randomCode(int n) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < n; i++) sb.append(CODE_CHARS.charAt(rnd.nextInt(CODE_CHARS.length())));
        return sb.toString();
    }

    private JSONObject memberObj(String uid, String name) throws Exception {
        JSONObject m = new JSONObject();
        m.put("uid", uid);
        m.put("name", name == null || name.trim().isEmpty() ? uid : name.trim());
        m.put("at", System.currentTimeMillis());
        return m;
    }

    private void teamEmit(boolean ok, boolean joined, JSONObject rec, String msg) {
        StringBuilder sb = new StringBuilder();
        sb.append("{\"t\":\"team\",\"ok\":").append(ok)
          .append(",\"joined\":").append(joined);
        if (rec != null) {
            sb.append(",\"code\":\"").append(esc(rec.optString("code"))).append('"')
              .append(",\"name\":\"").append(esc(rec.optString("name"))).append('"')
              .append(",\"owner\":\"").append(esc(rec.optString("owner"))).append('"')
              .append(",\"created\":").append(rec.optLong("created", 0));
            JSONArray mem = rec.optJSONArray("members");
            sb.append(",\"members\":").append(mem == null ? "[]" : mem.toString());
        }
        sb.append(",\"sync\":").append(team().optBoolean("sync", false));
        if (msg != null) sb.append(",\"msg\":\"").append(esc(msg)).append('"');
        sb.append('}');
        emit(sb.toString());
    }

    private void teamFail(String msg) { emit("{\"t\":\"team\",\"ok\":false,\"msg\":\"" + esc(msg) + "\"}"); }

    /** 创建团队：生成 6 位团队码，把记录写到桶里，成员一开始只有自己。 */
    void teamCreate(final String name) {
        worker.execute(() -> {
            try {
                String uid = sessionUser();
                if (uid.isEmpty()) { teamFail("请先登录"); return; }
                if (!configured()) { teamFail("请先配置云端存储"); return; }
                JSONObject c = cfg();

                String code = null;
                for (int i = 0; i < 6 && code == null; i++) {
                    String cand = randomCode(6);
                    S3Client.Result probe = S3Client.getText(c.optString("endpoint"), c.optString("region", "eu"),
                            c.optString("bucket"), c.optString("ak"), c.optString("sk"), teamObjectKey(cand));
                    if (probe.code == 404) code = cand;
                }
                if (code == null) { teamFail("生成团队码失败，请重试"); return; }

                JSONObject t = new JSONObject();
                t.put("code", code);
                t.put("name", name == null || name.trim().isEmpty() ? "我的团队" : name.trim());
                t.put("owner", uid);
                t.put("created", System.currentTimeMillis());
                JSONArray mem = new JSONArray();
                mem.put(memberObj(uid, session().optString("name")));
                t.put("members", mem);

                S3Client.Result w = S3Client.putBytes(c.optString("endpoint"), c.optString("region", "eu"),
                        c.optString("bucket"), c.optString("ak"), c.optString("sk"), teamObjectKey(code),
                        t.toString().getBytes(StandardCharsets.UTF_8), "application/json", null);
                if (!w.ok) { teamFail(w.message); return; }

                saveTeam(code, t.optString("name"), true);
                teamEmit(true, true, t, "团队已创建");
            } catch (Exception e) {
                teamFail("创建失败：" + e.getMessage());
            }
        });
    }

    /** 加入团队：凭团队码把记录读出来，把自己追加进成员列表再写回。 */
    void teamJoin(final String input) {
        worker.execute(() -> {
            try {
                String uid = sessionUser();
                if (uid.isEmpty()) { teamFail("请先登录"); return; }
                if (!configured()) { teamFail("请先配置云端存储"); return; }
                String code = input == null ? "" : input.trim().toUpperCase(Locale.US);
                if (!code.matches("[A-Z0-9]{6}")) { teamFail("团队码为 6 位字母数字"); return; }

                JSONObject c = cfg();
                S3Client.Result r = S3Client.getText(c.optString("endpoint"), c.optString("region", "eu"),
                        c.optString("bucket"), c.optString("ak"), c.optString("sk"), teamObjectKey(code));
                if (r.code == 404) { teamFail("团队码不存在，找管理员核对"); return; }
                if (!r.ok) { teamFail(r.message); return; }

                JSONObject t = new JSONObject(r.body);
                JSONArray mem = t.optJSONArray("members");
                if (mem == null) { mem = new JSONArray(); t.put("members", mem); }
                boolean has = false;
                for (int i = 0; i < mem.length(); i++) {
                    JSONObject m = mem.optJSONObject(i);
                    if (m != null && uid.equals(m.optString("uid"))) { has = true; break; }
                }
                if (!has) mem.put(memberObj(uid, session().optString("name")));

                S3Client.Result w = S3Client.putBytes(c.optString("endpoint"), c.optString("region", "eu"),
                        c.optString("bucket"), c.optString("ak"), c.optString("sk"), teamObjectKey(code),
                        t.toString().getBytes(StandardCharsets.UTF_8), "application/json", null);
                if (!w.ok) { teamFail(w.message); return; }

                saveTeam(code, t.optString("name"), true);
                teamEmit(true, true, t, has ? "已在该团队" : "已加入团队");
            } catch (Exception e) {
                teamFail("加入失败：" + e.getMessage());
            }
        });
    }

    /** 拉取团队最新记录（成员名单/名称可能被别人改过）。 */
    void teamInfo() {
        worker.execute(() -> {
            try {
                JSONObject local = team();
                String code = local.optString("code", "");
                if (code.isEmpty()) { teamEmit(true, false, null, null); return; }
                JSONObject c = cfg();
                S3Client.Result r = S3Client.getText(c.optString("endpoint"), c.optString("region", "eu"),
                        c.optString("bucket"), c.optString("ak"), c.optString("sk"), teamObjectKey(code));
                if (r.code == 404) {
                    sp.edit().remove(K_TEAM).apply();
                    teamEmit(true, false, null, "团队已不存在");
                    return;
                }
                if (!r.ok) { teamFail(r.message); return; }
                JSONObject t = new JSONObject(r.body);
                saveTeam(code, t.optString("name"), local.optBoolean("sync", true));
                teamEmit(true, true, t, null);
            } catch (Exception e) {
                teamFail("读取失败：" + e.getMessage());
            }
        });
    }

    /** 退出团队：从成员列表里摘掉自己。云端写失败也照退，本机不再同步。 */
    void teamLeave() {
        worker.execute(() -> {
            try {
                JSONObject local = team();
                String code = local.optString("code", "");
                String uid = sessionUser();
                if (code.isEmpty()) { teamEmit(true, false, null, null); return; }
                JSONObject c = cfg();
                S3Client.Result r = S3Client.getText(c.optString("endpoint"), c.optString("region", "eu"),
                        c.optString("bucket"), c.optString("ak"), c.optString("sk"), teamObjectKey(code));
                if (r.ok) {
                    JSONObject t = new JSONObject(r.body);
                    JSONArray mem = t.optJSONArray("members");
                    JSONArray keep = new JSONArray();
                    if (mem != null) {
                        for (int i = 0; i < mem.length(); i++) {
                            JSONObject m = mem.optJSONObject(i);
                            if (m == null || uid.equals(m.optString("uid"))) continue;
                            keep.put(m);
                        }
                    }
                    t.put("members", keep);
                    S3Client.putBytes(c.optString("endpoint"), c.optString("region", "eu"),
                            c.optString("bucket"), c.optString("ak"), c.optString("sk"), teamObjectKey(code),
                            t.toString().getBytes(StandardCharsets.UTF_8), "application/json", null);
                }
                sp.edit().remove(K_TEAM).apply();
                teamEmit(true, false, null, "已退出团队");
            } catch (Exception e) {
                teamFail("退出失败：" + e.getMessage());
            }
        });
    }

    /** 同步开关：打开后每张新照片额外往团队目录写一份。 */
    void teamSync(boolean on) {
        JSONObject t = team();
        if (t.optString("code", "").isEmpty()) { teamFail("还没加入团队"); return; }
        saveTeam(t.optString("code"), t.optString("name"), on);
        teamEmit(true, true, null, on ? "已开启团队同步" : "已关闭团队同步");
    }

    /** 团队相册：列举 _team/&lt;code&gt;/ 下的对象。 */
    void listTeam(String token, int max) {
        worker.execute(() -> {
            try {
                JSONObject local = team();
                String code = local.optString("code", "");
                if (code.isEmpty()) { emit("{\"t\":\"list\",\"ok\":false,\"msg\":\"还没加入团队\"}"); return; }
                JSONObject c = cfg();
                String prefix = S3Client.trimSlash(c.optString("prefix", ""));
                String p = (prefix.isEmpty() ? "" : prefix + "/") + "_team/" + code + "/";
                S3Client.Listing ls = S3Client.list(c.optString("endpoint"), c.optString("region", "eu"),
                        c.optString("bucket"), c.optString("ak"), c.optString("sk"),
                        p, token == null ? "" : token, max <= 0 ? 100 : max);
                if (!ls.ok) { emit("{\"t\":\"list\",\"ok\":false,\"msg\":\"" + esc(ls.message) + "\"}"); return; }

                StringBuilder arr = new StringBuilder();
                for (S3Client.Item it : ls.items) {
                    String name = it.key.substring(it.key.lastIndexOf('/') + 1);
                    String url = S3Client.presignGet(c.optString("endpoint"), c.optString("region", "eu"),
                            c.optString("bucket"), c.optString("ak"), c.optString("sk"), it.key, 3600);
                    if (arr.length() > 0) arr.append(',');
                    arr.append("{\"key\":\"").append(esc(it.key)).append('"')
                            .append(",\"name\":\"").append(esc(name)).append('"')
                            .append(",\"size\":").append(it.size)
                            .append(",\"time\":\"").append(esc(fmtTime(it.lastModified))).append('"')
                            .append(",\"url\":\"").append(esc(url == null ? "" : url)).append("\"}");
                }
                emit("{\"t\":\"list\",\"ok\":true,\"team\":true,\"items\":[" + arr + "],\"next\":\""
                        + esc(ls.nextToken == null ? "" : ls.nextToken) + "\",\"more\":" + ls.truncated + "}");
            } catch (Exception e) {
                emit("{\"t\":\"list\",\"ok\":false,\"msg\":\"" + esc(e.getMessage()) + "\"}");
            }
        });
    }

    // ================= 用量 =================

    /** 云端占用：按用户目录翻页累加（最多 10 页 1 万个对象，够用且不至于卡死）。 */
    void usage() {
        worker.execute(() -> {
            try {
                long queueBytes = 0;
                File[] qs = dir.listFiles();
                if (qs != null) for (File f : qs) if (f.isFile()) queueBytes += f.length();

                long cloudBytes = 0;
                int cloudCount = 0;
                String token = "";
                if (configured() && !sessionUser().isEmpty()) {
                    JSONObject c = cfg();
                    for (int page = 0; page < 10; page++) {
                        S3Client.Listing ls = S3Client.list(c.optString("endpoint"), c.optString("region", "eu"),
                                c.optString("bucket"), c.optString("ak"), c.optString("sk"),
                                userPrefix(), token, 1000);
                        if (!ls.ok) break;
                        for (S3Client.Item it : ls.items) { cloudBytes += it.size; cloudCount++; }
                        if (!ls.truncated || ls.nextToken == null || ls.nextToken.isEmpty()) break;
                        token = ls.nextToken;
                    }
                }
                emit("{\"t\":\"usage\",\"queue\":" + queueBytes + ",\"cloud\":" + cloudBytes
                        + ",\"count\":" + cloudCount + "}");
            } catch (Exception e) {
                emit("{\"t\":\"usage\",\"queue\":0,\"cloud\":0,\"count\":0}");
            }
        });
    }

    // ================= 资料 =================

    /** 改名：只动显示名，工号是登录凭据，不允许改。 */
    void rename(final String name) {
        worker.execute(() -> {
            try {
                String uid = sessionUser();
                if (uid.isEmpty()) { authFail("rename", "未登录"); return; }
                String n = name == null ? "" : name.trim();
                if (n.isEmpty() || n.length() > 20) { authFail("rename", "姓名需 1–20 个字"); return; }
                JSONObject u = fetchUser(uid);
                if (u == null) { authFail("rename", "账号记录读取失败"); return; }
                u.put("name", n);
                u.put("updated", System.currentTimeMillis());
                if (!putUser(u)) { authFail("rename", "写入失败，检查网络"); return; }
                saveSession(uid, n);
                authOk("rename", uid, n);
            } catch (Exception e) {
                authFail("rename", "改名失败：" + e.getMessage());
            }
        });
    }

    // ================= 录像分片 =================

    private File recFile;
    private String recName, recMime;

    /**
     * 录像分片写盘。JS 端 recorder.start(1000) 每秒丢一块过来，
     * 不再等录完把几十 MB 的 blob 转成 base64 一次性过桥——那是必 OOM 的。
     */
    synchronized void recStart(String name, String mime) {
        try {
            recAbortInternal();
            recName = name;
            recMime = (mime == null || mime.isEmpty()) ? "video/mp4" : mime;
            recFile = new File(dir, "rec_" + System.currentTimeMillis() + ".part");
            emit("{\"t\":\"recstart\",\"name\":\"" + esc(name) + "\"}");
        } catch (Exception e) {
            emit("{\"t\":\"recfail\",\"msg\":\"" + esc(e.getMessage()) + "\"}");
        }
    }

    synchronized void recChunk(String base64) {
        if (recFile == null) return;
        try {
            byte[] d = Base64.decode(base64, Base64.DEFAULT);
            try (FileOutputStream o = new FileOutputStream(recFile, true)) { o.write(d); }
        } catch (Exception ignored) { }
    }

    synchronized void recFinish() {
        if (recFile == null) return;
        File f = recFile;
        String name = recName, mime = recMime;
        recFile = null;
        if (!f.isFile() || f.length() == 0) { f.delete(); emit("{\"t\":\"recfail\",\"msg\":\"录像为空\"}"); return; }
        enqueueFile(f, name, mime);
    }

    synchronized void recAbort() { recAbortInternal(); }

    private void recAbortInternal() {
        if (recFile != null) { recFile.delete(); recFile = null; }
    }

    // ================= 工具 =================

    private static byte[] readBytes(File f) throws IOException {
        byte[] buf = new byte[(int) f.length()];
        try (java.io.FileInputStream in = new java.io.FileInputStream(f)) {
            int off = 0, n;
            while (off < buf.length && (n = in.read(buf, off, buf.length - off)) > 0) off += n;
        }
        return buf;
    }

    private static String fmtTime(String iso) {
        if (iso == null || iso.length() < 19) return iso == null ? "" : iso;
        try {
            SimpleDateFormat in = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US);
            in.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
            Date d = in.parse(iso.substring(0, 19));
            SimpleDateFormat out = new SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.CHINA);
            out.setTimeZone(java.util.TimeZone.getDefault());
            return out.format(d);
        } catch (Exception e) {
            return iso;
        }
    }

    List<String> pendingNames() {
        List<String> out = new ArrayList<>();
        File[] fs = dir.listFiles((d, n) -> n.endsWith(".json"));
        if (fs == null) return out;
        for (File f : fs) {
            try { out.add(new JSONObject(read(f)).optString("name")); } catch (Exception ignored) { }
        }
        return out;
    }
}
