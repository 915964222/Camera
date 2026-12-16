package com.zhuangwei.watermarkcam;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.Base64;
import android.webkit.WebView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 本机网盘：照片在应用私有目录留一份，登录与否都能用。
 *
 * 为什么要单独留一份，而不是直接读系统相册：
 *  - WebView 里 <img src> 打不开 content:// （相册 URI），要显示就得原生读出来转 base64；
 *  - 读系统相册要 READ_MEDIA_IMAGES 权限，用户拒了就没图可看；
 *  - 应用私有目录不需要任何权限，卸载即清，也不会把用户的相册塞满重复文件。
 * 所以：网盘存私有副本（给应用内浏览），同时可选再存一份到系统相册（给外部用）。
 */
class LocalStore {

    private final MainActivity app;
    private final File dir;      // 原图
    private final File tdir;     // 缩略图
    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    LocalStore(MainActivity app) {
        this.app = app;
        this.dir = new File(app.getFilesDir(), "local_library");
        this.tdir = new File(app.getFilesDir(), "local_thumb");
        if (!dir.exists()) dir.mkdirs();
        if (!tdir.exists()) tdir.mkdirs();
        cleanOrphans();
    }

    /** 缩略图缓存超过 400 张就整目录清掉，重新按需生成，别让缓存无限长。 */
    private void cleanOrphans() {
        try {
            File[] ts = tdir.listFiles();
            if (ts != null && ts.length > 400) {
                for (File f : ts) f.delete();
            }
            File[] bs = dir.listFiles();
            if (bs != null) {
                long cut = System.currentTimeMillis() - 45L * 24 * 3600 * 1000;
                for (File f : bs) {
                    if (!f.isFile()) continue;
                    // 上次录像中途被杀留下的分片临时文件，直接清掉
                    if (f.getName().endsWith(".part")) { f.delete(); continue; }
                    if (f.lastModified() < cut) f.delete();
                }
            }
        } catch (Exception ignored) { }
    }

    // ===== 对外：存一张 =====
    void save(final String base64, final String name, final boolean alsoGallery) {
        worker.execute(() -> {
            try {
                byte[] data = Base64.decode(base64, Base64.DEFAULT);
                String finalName = safeName(name);
                String mime = mimeOf(finalName);
                File f = new File(dir, finalName);
                try (FileOutputStream o = new FileOutputStream(f)) { o.write(data); }
                // 先按落盘时间更新，保证列表排序稳定
                f.setLastModified(System.currentTimeMillis());

                boolean gallery = false;
                if (alsoGallery) gallery = app.saveToGallery(data, finalName, mime);

                if (!isVideoName(finalName)) makeThumb(f);

                JSONObject o = new JSONObject();
                o.put("t", "saved");
                o.put("ok", true);
                o.put("name", f.getName());
                o.put("size", f.length());
                o.put("time", f.lastModified());
                o.put("gallery", gallery);
                o.put("mime", mime);
                emit(o.toString());
            } catch (Exception e) {
                emit("{\"t\":\"saved\",\"ok\":false,\"msg\":\"" + esc(msg(e)) + "\"}");
            }
        });
    }

    // ===== 对外：录像分片直写 =====
    // 视频每秒一片追加到临时文件，录完再改成正式文件名。
    // 不能在网页端把整段视频转成 base64 一次过桥——长一点的视频会超出 JS 桥上限/爆内存，表现为「录完没保存」。
    private File recTmp;
    private String recName;
    private boolean recGallery;

    void videoStart(final String name, final boolean alsoGallery) {
        worker.execute(() -> {
            try {
                if (recTmp != null) { recTmp.delete(); recTmp = null; }
                recName = safeName(name);
                recGallery = alsoGallery;
                recTmp = new File(dir, "rec_" + System.currentTimeMillis() + ".part");
                try (FileOutputStream o = new FileOutputStream(recTmp, false)) { /* 建空文件 */ }
            } catch (Exception e) { recTmp = null; }
        });
    }

    void videoChunk(final String base64) {
        worker.execute(() -> {
            if (recTmp == null) return;
            try {
                byte[] d = Base64.decode(base64, Base64.DEFAULT);
                try (FileOutputStream o = new FileOutputStream(recTmp, true)) { o.write(d); }
            } catch (Exception ignored) { }
        });
    }

    void videoFinish() {
        worker.execute(() -> {
            try {
                if (recTmp == null || !recTmp.isFile() || recTmp.length() == 0) {
                    if (recTmp != null) recTmp.delete();
                    recTmp = null;
                    emit("{\"t\":\"saved\",\"ok\":false,\"msg\":\"录像为空\"}");
                    return;
                }
                File f = new File(dir, recName);
                if (f.exists()) f.delete();
                if (!recTmp.renameTo(f)) {
                    try (java.io.FileInputStream in = new java.io.FileInputStream(recTmp);
                         FileOutputStream o = new FileOutputStream(f)) {
                        byte[] buf = new byte[64 * 1024];
                        int n;
                        while ((n = in.read(buf)) > 0) o.write(buf, 0, n);
                    }
                    recTmp.delete();
                }
                recTmp = null;
                f.setLastModified(System.currentTimeMillis());

                String mime = mimeOf(recName);
                boolean gallery = false;
                if (recGallery) {
                    try { gallery = app.saveToGallery(readFile(f), recName, mime); } catch (Exception ignored) { }
                }

                JSONObject o = new JSONObject();
                o.put("t", "saved");
                o.put("ok", true);
                o.put("name", f.getName());
                o.put("size", f.length());
                o.put("time", f.lastModified());
                o.put("gallery", gallery);
                o.put("mime", mime);
                emit(o.toString());
            } catch (Exception e) {
                emit("{\"t\":\"saved\",\"ok\":false,\"msg\":\"" + esc(msg(e)) + "\"}");
            }
        });
    }

    void videoAbort() {
        worker.execute(() -> {
            if (recTmp != null) { recTmp.delete(); recTmp = null; }
        });
    }

    // ===== 对外：列表 =====
    void list() {
        worker.execute(() -> {
            try {
                List<File> items = new ArrayList<>();
                File[] fs = dir.listFiles();
                if (fs != null) for (File f : fs) if (f.isFile() && !f.getName().endsWith(".part")) items.add(f);
                Collections.sort(items, new Comparator<File>() {
                    @Override public int compare(File a, File b) { return Long.compare(b.lastModified(), a.lastModified()); }
                });
                JSONArray arr = new JSONArray();
                long total = 0;
                for (File f : items) {
                    JSONObject o = new JSONObject();
                    o.put("name", f.getName());
                    o.put("size", f.length());
                    o.put("time", f.lastModified());
                    arr.put(o);
                    total += f.length();
                }
                JSONObject out = new JSONObject();
                out.put("t", "list");
                out.put("ok", true);
                out.put("items", arr);
                out.put("count", items.size());
                out.put("total", total);
                emit(out.toString());
            } catch (Exception e) {
                emit("{\"t\":\"list\",\"ok\":false,\"msg\":\"" + esc(msg(e)) + "\"}");
            }
        });
    }

    // ===== 对外：缩略图 =====
    void thumb(final String name) {
        worker.execute(() -> {
            try {
                File t = new File(tdir, safeName(name) + ".jpg");
                if (!t.exists() || t.length() == 0) {
                    File src = new File(dir, safeName(name));
                    if (!src.exists()) { emit("{\"t\":\"thumb\",\"name\":\"" + esc(name) + "\",\"data\":\"\"}"); return; }
                    makeThumb(src);
                }
                if (!t.exists()) { emit("{\"t\":\"thumb\",\"name\":\"" + esc(name) + "\",\"data\":\"\"}"); return; }
                byte[] b = readFile(t);
                String b64 = Base64.encodeToString(b, Base64.NO_WRAP);
                emit("{\"t\":\"thumb\",\"name\":\"" + esc(name) + "\",\"data\":\"data:image/jpeg;base64," + b64 + "\"}");
            } catch (Exception e) {
                emit("{\"t\":\"thumb\",\"name\":\"" + esc(name) + "\",\"data\":\"\"}");
            }
        });
    }

    // ===== 对外：看大图 =====
    void read(final String name) {
        worker.execute(() -> {
            try {
                File f = new File(dir, safeName(name));
                if (!f.exists()) { emit("{\"t\":\"read\",\"name\":\"" + esc(name) + "\",\"ok\":false,\"msg\":\"文件不存在\"}"); return; }
                byte[] b = readFile(f);
                String mime = mimeOf(name);
                String b64 = Base64.encodeToString(b, Base64.NO_WRAP);
                emit("{\"t\":\"read\",\"name\":\"" + esc(name) + "\",\"ok\":true,\"mime\":\"" + mime
                        + "\",\"data\":\"data:" + mime + ";base64," + b64 + "\"}");
            } catch (Exception e) {
                emit("{\"t\":\"read\",\"name\":\"" + esc(name) + "\",\"ok\":false,\"msg\":\"" + esc(msg(e)) + "\"}");
            }
        });
    }

    // ===== 对外：删除 =====
    void delete(final String name) {
        worker.execute(() -> {
            boolean ok;
            try {
                ok = new File(dir, safeName(name)).delete();
                new File(tdir, safeName(name) + ".jpg").delete();
            } catch (Exception e) { ok = false; }
            emit("{\"t\":\"deleted\",\"name\":\"" + esc(name) + "\",\"ok\":" + ok + "}");
        });
    }

    // ===== 对外：导出到系统相册 =====
    void export(final String name) {
        worker.execute(() -> {
            try {
                File f = new File(dir, safeName(name));
                if (!f.exists()) { emit("{\"t\":\"exported\",\"name\":\"" + esc(name) + "\",\"ok\":false,\"msg\":\"文件不存在\"}"); return; }
                boolean ok = app.saveToGallery(readFile(f), f.getName(), mimeOf(name));
                emit("{\"t\":\"exported\",\"name\":\"" + esc(name) + "\",\"ok\":" + ok + "}");
            } catch (Exception e) {
                emit("{\"t\":\"exported\",\"name\":\"" + esc(name) + "\",\"ok\":false,\"msg\":\"" + esc(msg(e)) + "\"}");
            }
        });
    }

    // ===== 对外：清空 =====
    void clear() {
        worker.execute(() -> {
            int n = 0;
            try {
                File[] fs = dir.listFiles();
                if (fs != null) for (File f : fs) if (f.isFile() && f.delete()) n++;
                File[] ts = tdir.listFiles();
                if (ts != null) for (File f : ts) f.delete();
            } catch (Exception ignored) { }
            emit("{\"t\":\"cleared\",\"ok\":true,\"count\":" + n + "}");
        });
    }

    // ===== 对外：用量 =====
    void stats() {
        worker.execute(() -> {
            long bytes = 0, thumb = 0;
            int count = 0;
            try {
                File[] fs = dir.listFiles();
                if (fs != null) for (File f : fs) if (f.isFile()) { bytes += f.length(); count++; }
                File[] ts = tdir.listFiles();
                if (ts != null) for (File f : ts) if (f.isFile()) thumb += f.length();
            } catch (Exception ignored) { }
            emit("{\"t\":\"stats\",\"bytes\":" + bytes + ",\"count\":" + count + ",\"thumb\":" + thumb + "}");
        });
    }

    // ===== 对外：批量删除 =====
    void deleteMany(final String namesJson) {
        worker.execute(() -> {
            int n = 0;
            JSONArray names = new JSONArray();
            try {
                JSONArray in = new JSONArray(namesJson == null ? "[]" : namesJson);
                for (int i = 0; i < in.length(); i++) {
                    String name = in.optString(i, "");
                    if (name.isEmpty()) continue;
                    boolean ok = new File(dir, safeName(name)).delete();
                    new File(tdir, safeName(name) + ".jpg").delete();
                    if (ok) { n++; names.put(name); }
                }
            } catch (Exception ignored) { }
            emit("{\"t\":\"deletedMany\",\"ok\":true,\"count\":" + n + ",\"names\":" + names + "}");
        });
    }

    // ===== 内部 =====
    private void makeThumb(File src) {
        try {
            String n = src.getName();
            if (isVideoName(n)) return;   // 视频不做缩略图，界面用占位
            File t = new File(tdir, n + ".jpg");
            if (t.exists() && t.length() > 0) return;

            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(src.getAbsolutePath(), o);
            int w = o.outWidth, h = o.outHeight;
            if (w <= 0 || h <= 0) return;
            int sample = 1;
            while (w / (sample * 2) >= 360 && h / (sample * 2) >= 360) sample *= 2;

            BitmapFactory.Options o2 = new BitmapFactory.Options();
            o2.inSampleSize = sample;
            Bitmap bm = BitmapFactory.decodeFile(src.getAbsolutePath(), o2);
            if (bm == null) return;

            int tw = bm.getWidth(), th = bm.getHeight();
            float scale = Math.min(360f / tw, 360f / th);
            if (scale < 1f) {
                Bitmap sc = Bitmap.createScaledBitmap(bm, Math.max(1, (int) (tw * scale)), Math.max(1, (int) (th * scale)), true);
                if (sc != bm) bm.recycle();
                bm = sc;
            }
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            bm.compress(Bitmap.CompressFormat.JPEG, 72, bo);
            bm.recycle();
            try (FileOutputStream fo = new FileOutputStream(t)) { fo.write(bo.toByteArray()); }
        } catch (Exception ignored) { }
    }

    private static byte[] readFile(File f) throws Exception {
        byte[] b = new byte[(int) f.length()];
        try (java.io.FileInputStream in = new java.io.FileInputStream(f)) {
            int off = 0;
            while (off < b.length) {
                int r = in.read(b, off, b.length - off);
                if (r <= 0) break;
                off += r;
            }
        }
        return b;
    }

    /** 按扩展名判 MIME：WebView 的 MediaRecorder 多数产出 webm，不能一律当 jpeg/mp4 处理。 */
    static String mimeOf(String name) {
        String n = name == null ? "" : name.toLowerCase(java.util.Locale.US);
        if (n.endsWith(".mp4") || n.endsWith(".mov")) return "video/mp4";
        if (n.endsWith(".webm")) return "video/webm";
        if (n.endsWith(".3gp")) return "video/3gpp";
        if (n.endsWith(".png")) return "image/png";
        return "image/jpeg";
    }

    static boolean isVideoName(String name) {
        return mimeOf(name).startsWith("video");
    }

    /** 文件名只留安全字符，防目录穿越。 */
    private static String safeName(String n) {
        if (n == null) return "unknown.jpg";
        String s = n.replaceAll("[\\\\/:*?\"<>|]", "_").trim();
        if (s.isEmpty()) s = "unknown.jpg";
        return s.length() > 120 ? s.substring(s.length() - 120) : s;
    }

    private static String msg(Exception e) {
        return e == null ? "未知错误" : (e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage());
    }

    private static String esc(String s) {
        if (s == null) return "";
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': b.append("\\\""); break;
                case '\\': b.append("\\\\"); break;
                case '\n': b.append("\\n"); break;
                case '\r': b.append("\\r"); break;
                case '\t': b.append("\\t"); break;
                default:
                    if (c < 0x20) b.append(' ');
                    else b.append(c);
            }
        }
        return b.toString();
    }

    private void emit(String json) {
        app.evalJs("window.__localEvent&&window.__localEvent(" + json + ")");
    }
}
