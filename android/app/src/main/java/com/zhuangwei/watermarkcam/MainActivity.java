package com.zhuangwei.watermarkcam;

import android.Manifest;
import android.app.AlertDialog;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import androidx.core.content.FileProvider;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.PointF;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.media.FaceDetector;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Looper;
import android.provider.MediaStore;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;

public class MainActivity extends BridgeActivity {
    private static final int REQ = 1001;       // 相机 + 存储
    private static final int REQ_GEO = 1002;   // 定位单独一条，别和上面抢

    private CloudQueue cloud;
    private LocalStore local;
    private MediaSaver saver;
    // 定位权限申请防重入：WebView prompt 与原生 requestLocation 可能同时触发，
    // 两次 requestPermissions 会互相吞掉，用一个标志位合并成一次。
    private boolean geoPermAsking = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        requestPerms();
        final WebView wv = getBridge().getWebView();
        saver = new MediaSaver();
        wv.addJavascriptInterface(saver, "NativeSaver");
        cloud = new CloudQueue(this);
        wv.addJavascriptInterface(new CloudBridge(), "NativeCloud");
        local = new LocalStore(this);
        wv.addJavascriptInterface(new LocalBridge(), "NativeLocal");
        wv.addJavascriptInterface(new BeautyBridge(), "NativeBeauty");
        // 允许自动播放与 getUserMedia，不强制用户手势
        wv.getSettings().setMediaPlaybackRequiresUserGesture(false);
        wv.getSettings().setJavaScriptEnabled(true);
        wv.getSettings().setDomStorageEnabled(true);
        wv.getSettings().setGeolocationEnabled(true);
        // 关键修复：Capacitor 自带的 geolocation 回调会和启动时的权限请求撞在一起，
        // 小米等机型上两个请求互相吞掉，watchPosition 就永远不回调，界面一直「定位中…」。
        // 这里自己接管：有权限直接放行，没权限就单独申请，授予后让网页重试。
        wv.setWebChromeClient(new BridgeWebChromeClient(getBridge()) {
            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                boolean granted = hasLocationPermission();
                if (granted) {
                    callback.invoke(origin, true, true);   // 同意并记住，后续不再问
                } else {
                    callback.invoke(origin, false, false);
                    runOnUiThread(MainActivity.this::requestGeoPerms);
                }
            }
        });
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            wv.getSettings().setSafeBrowsingEnabled(false);
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        // 切回前台通知网页补一次定位/地址（首次启动页面还没加载，__zwResume 未定义会静默跳过）
        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                final WebView wv = getBridge().getWebView();
                wv.post(() -> {
                    try {
                        wv.evaluateJavascript("window.__zwResume&&window.__zwResume()", null);
                    } catch (Exception ignored) { }
                });
            }
        } catch (Exception ignored) { }
    }

    @Override
    public void onDestroy() {
        stopNativeLocation();
        super.onDestroy();
    }

    // ===== 返回键：二次确认，不让人手滑一下就退掉 =====
    // 完全接管返回键：先问网页要不要处理（关面板 / 弹确认层），网页说处理了就不退。
    // 网页还没加载好时才走原生弹框兜底。
    @Override
    public void onBackPressed() {
        WebView wv = (getBridge() != null) ? getBridge().getWebView() : null;
        if (wv == null) { askExitNative(); return; }
        try {
            wv.evaluateJavascript(
                "(function(){try{return String((window.__zwBack&&window.__zwBack())||'0')}catch(e){return '0'}})()",
                value -> {
                    String v = value == null ? "" : value.replace("\"", "").trim();
                    if (!"1".equals(v)) askExitNative();
                });
        } catch (Exception e) {
            askExitNative();
        }
    }

    private void askExitNative() {
        runOnUiThread(() -> {
            if (isFinishing() || isDestroyed()) return;
            new AlertDialog.Builder(this)
                .setTitle("退出水印相机？")
                .setMessage("未保存的编辑与拍摄进度会丢失")
                .setNegativeButton("取消", null)
                .setPositiveButton("退出", (d, w) -> finish())
                .show();
        });
    }

    private boolean hasLocationPermission() {
        return ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
            || ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private void requestPerms() {
        List<String> need = new ArrayList<>();
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED)
            need.add(Manifest.permission.CAMERA);
        if (Build.VERSION.SDK_INT <= 32) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED)
                need.add(Manifest.permission.WRITE_EXTERNAL_STORAGE);
        } else {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_MEDIA_IMAGES) != PackageManager.PERMISSION_GRANTED)
                need.add(Manifest.permission.READ_MEDIA_IMAGES);
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_MEDIA_VIDEO) != PackageManager.PERMISSION_GRANTED)
                need.add(Manifest.permission.READ_MEDIA_VIDEO);
        }
        // 定位权限跟着启动一起申请：否则页面 geo() 跑在前面，WebView 内核与原生兜底
        // 会各自弹一次权限框，两个请求互相吞，结果哪个都没拿到。
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED)
            need.add(Manifest.permission.ACCESS_FINE_LOCATION);
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED)
            need.add(Manifest.permission.ACCESS_COARSE_LOCATION);
        if (!need.isEmpty()) ActivityCompat.requestPermissions(this, need.toArray(new String[0]), REQ);
    }

    private void requestGeoPerms() {
        // 防重入：WebView 的 onGeolocationPermissionsShowPrompt 与原生 requestLocation
        // 可能在同一次 geo() 里先后触发，重复 requestPermissions 会互相吞掉。
        if (geoPermAsking) return;
        List<String> need = new ArrayList<>();
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED)
            need.add(Manifest.permission.ACCESS_FINE_LOCATION);
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED)
            need.add(Manifest.permission.ACCESS_COARSE_LOCATION);
        if (need.isEmpty()) { postGeoRetry(); return; }
        geoPermAsking = true;
        ActivityCompat.requestPermissions(this, need.toArray(new String[0]), REQ_GEO);
    }

    // 让网页立刻重新定位，用户不用再点一次「自动定位」
    private void postGeoRetry() {
        if (getBridge() == null) return;
        final WebView v = getBridge().getWebView();
        if (v == null) return;
        v.post(() -> {
            try {
                v.evaluateJavascript("window.__zw&&window.__zw.geo&&window.__zw.geo(true)", null);
            } catch (Exception ignored) { }
        });
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_GEO) geoPermAsking = false;   // 解锁，允许后续再次申请
        if (requestCode != REQ && requestCode != REQ_GEO) return;
        boolean locOk = false;
        for (int i = 0; i < permissions.length && i < grantResults.length; i++) {
            String p = permissions[i];
            boolean isLoc = Manifest.permission.ACCESS_FINE_LOCATION.equals(p)
                    || Manifest.permission.ACCESS_COARSE_LOCATION.equals(p);
            if (isLoc && grantResults[i] == PackageManager.PERMISSION_GRANTED) locOk = true;
        }
        // 启动那批权限(REQ)里也带定位，用户点允许后同样要触发一次定位
        if (locOk) postGeoRetry();
    }

    // ===== 原生定位：连续取点，给网页做选优与精化 =====
    // 只认 30 秒内的定位：更早的缓存可能已经在几条街外，不能冒充当前位置
    private static final long LOC_FRESH_MS = 30000;
    // 原生连续监听上限 45 秒：网页侧一轮最长 60 秒（15 秒硬超时 + 45 秒精化），原生覆盖大部分窗口；
    // 网页提前拿到足够准的点会调 stopLocation 立刻收工，不用每次耗满
    private static final long LOC_LISTEN_MS = 45000L;
    private static boolean isFreshLocation(Location l) {
        if (l == null) return false;
        long age = System.currentTimeMillis() - l.getTime();
        return age >= 0 && age <= LOC_FRESH_MS;
    }

    private android.os.Handler locHandler = null;
    private LocationListener locListener = null;

    // 撤掉上一轮还没到期的连续监听，避免重复请求叠加耗电
    private void stopNativeLocation() {
        if (locListener != null) {
            try {
                LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
                if (lm != null) lm.removeUpdates(locListener);
            } catch (Exception ignored) { }
            locListener = null;
        }
        if (locHandler != null) locHandler.removeCallbacksAndMessages(null);
    }

    private void requestNativeLocation() {
        if (!hasLocationPermission()) { sendLoc(null, "permission"); return; }
        LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) { sendLoc(null, "noservice"); return; }
        stopNativeLocation();

        // 先给最后一次已知位置（仅限 30 秒内的新鲜点，室内也能马上有结果）
        Location best = null;
        for (String p : new String[]{LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER}) {
            try {
                if (!lm.isProviderEnabled(p)) continue;
                Location l = lm.getLastKnownLocation(p);
                if (!isFreshLocation(l)) continue;
                if (best == null || l.getTime() > best.getTime()) best = l;
            } catch (Exception ignored) { }
        }
        if (best != null) sendLoc(best, null);

        // 连续监听：GPS 首点常很粗、几秒后才收敛到 5~10 米，多收几个点交给网页选优/精化；
        // 之前只 requestSingleUpdate 一次，首点不准就再没有机会纠正。
        // Android 12+ 再加一路 FUSED_PROVIDER（系统融合定位）：室内/弱 GPS 时比单靠网络定位更快更准
        final LocationListener lis = new LocationListener() {
            @Override public void onLocationChanged(Location l) { if (isFreshLocation(l)) sendLoc(l, null); }
            @Override public void onStatusChanged(String provider, int status, Bundle extras) { }
            @Override public void onProviderEnabled(String provider) { }
            @Override public void onProviderDisabled(String provider) { }
        };
        locListener = lis;
        String[] provs = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                ? new String[]{LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER, LocationManager.FUSED_PROVIDER}
                : new String[]{LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER};
        for (String p : provs) {
            try {
                if (!lm.isProviderEnabled(p)) continue;
                long minMs = LocationManager.NETWORK_PROVIDER.equals(p) ? 2000L : 1000L;
                lm.requestLocationUpdates(p, minMs, 0f, lis, Looper.getMainLooper());
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    lm.getCurrentLocation(p, null, getMainExecutor(), l -> { if (isFreshLocation(l)) sendLoc(l, null); });
                }
            } catch (Exception ignored) { }
        }
        if (locHandler == null) locHandler = new android.os.Handler(Looper.getMainLooper());
        locHandler.postDelayed(this::stopNativeLocation, LOC_LISTEN_MS);
    }

    private void sendLoc(final Location l, final String err) {
        if (getBridge() == null) return;
        final WebView v = getBridge().getWebView();
        if (v == null) return;
        final String js;
        if (l == null) {
            js = "window.__nativeLocFail&&window.__nativeLocFail(" + (err == null ? "" : "'" + err + "'") + ")";
        } else {
            float acc = l.hasAccuracy() ? l.getAccuracy() : 0f;
            float hd = l.hasBearing() ? l.getBearing() : -1f;
            // 第 5 个参数是定位时间戳，网页据此丢弃陈旧缓存
            js = "window.__nativeLoc&&window.__nativeLoc(" + l.getLatitude() + "," + l.getLongitude() + "," + acc + "," + hd + "," + l.getTime() + ")";
        }
        v.post(() -> {
            try { v.evaluateJavascript("(function(){" + js + "})()", null); } catch (Exception ignored) { }
        });
    }

    // 供 CloudQueue 回调网页
    void evalJs(final String js) {
        if (getBridge() == null) return;
        final WebView v = getBridge().getWebView();
        if (v == null) return;
        v.post(() -> {
            try { v.evaluateJavascript(js, null); } catch (Exception ignored) { }
        });
    }

    /** 云端：配置 / 上传队列 / 账号 */
    public class CloudBridge {
        @JavascriptInterface
        public void setConfig(String json) { cloud.setConfig(json); }

        @JavascriptInterface
        public void enqueue(String base64, String name, String mime, String meta) {
            cloud.enqueue(base64, name, mime, meta);
        }

        @JavascriptInterface
        public int pending() { return cloud.pending(); }

        @JavascriptInterface
        public void retryNow() { cloud.retryNow(); }

        @JavascriptInterface
        public void test() { cloud.test(); }

        @JavascriptInterface
        public void login(String uid, String pass) { cloud.login(uid, pass); }

        @JavascriptInterface
        public void register(String uid, String name, String pass) { cloud.register(uid, name, pass); }

        @JavascriptInterface
        public String session() { return cloud.sessionJson(); }

        @JavascriptInterface
        public void logout() { cloud.logout(); }

        // ---- 云端相册 ----
        @JavascriptInterface
        public void list(String token, int max) { cloud.listPhotos(token, max); }

        @JavascriptInterface
        public void thumb(String key) { cloud.thumb(key); }

        @JavascriptInterface
        public void deleteObject(String key) { cloud.deleteObject(key); }

        @JavascriptInterface
        public void photoUrl(String key) { cloud.photoUrl(key); }

        @JavascriptInterface
        public void saveCloud(String key, String name) { cloud.saveToGallery(key, name); }

        // ---- 队列 ----
        @JavascriptInterface
        public void queueDetail() { cloud.queueDetail(); }

        @JavascriptInterface
        public void dropItem(String id) { cloud.dropItem(id); }

        @JavascriptInterface
        public void retryItem(String id) { cloud.retryItem(id); }

        // ---- 账号安全 ----
        @JavascriptInterface
        public void changePassword(String oldPass, String newPass) { cloud.changePassword(oldPass, newPass); }

        @JavascriptInterface
        public void setRecovery(String code) { cloud.setRecovery(code); }

        @JavascriptInterface
        public void resetPassword(String uid, String code, String newPass) {
            cloud.resetPassword(uid, code, newPass);
        }

        @JavascriptInterface
        public void accountInfo() { cloud.accountInfo(); }

        @JavascriptInterface
        public void rename(String name) { cloud.rename(name); }

        // 拉取后端配置：App 里不写死桶和密钥，启动时从一个固定 URL 拉 JSON
        // 配置源可以是桶里的公开对象、Edge Function 或任何静态地址，轮换密钥不用发新包
        @JavascriptInterface
        public void fetchConfig(String url) {
            final String u = (url == null ? "" : url.trim());
            new Thread(() -> {
                String body = null, msg = null;
                try {
                    if (!u.startsWith("http")) throw new IllegalArgumentException("配置地址必须以 http 开头");
                    HttpURLConnection conn = (HttpURLConnection) new URL(u).openConnection();
                    conn.setConnectTimeout(8000);
                    conn.setReadTimeout(8000);
                    conn.setInstanceFollowRedirects(true);
                    conn.setRequestProperty("Cache-Control", "no-cache");
                    int code = conn.getResponseCode();
                    if (code != 200) throw new IllegalStateException("HTTP " + code);
                    java.io.ByteArrayOutputStream buf = new java.io.ByteArrayOutputStream();
                    java.io.InputStream in = conn.getInputStream();
                    byte[] b = new byte[8192];
                    int n, total = 0;
                    while ((n = in.read(b)) > 0) {
                        total += n;
                        if (total > 512 * 1024) throw new IllegalStateException("配置文件超过 512KB");
                        buf.write(b, 0, n);
                    }
                    in.close();
                    body = buf.toString("UTF-8");
                } catch (Exception e) {
                    msg = e.getMessage();
                }
                final String fb = body, fm = msg;
                evalJs("window.__cloudEvent&&window.__cloudEvent({t:'cfg',ok:" + (fb != null)
                        + (fb != null ? ",body:" + org.json.JSONObject.quote(fb)
                                  : ",msg:" + org.json.JSONObject.quote(fm == null ? "拉取失败" : fm))
                        + "})");
            }, "cfg-fetch").start();
        }

        // 通用 HTTP GET 回传 body：地址反查走这里，绕开 WebView 的跨域/网络栈限制。
        // 回传窗口 window.__amapHttp(body)，失败回传空串；extensions=all 响应含周边 POI/AOI
        // 可能较大，上限放宽到 1MB，连接 4 秒 / 读取 6 秒须小于前端 7 秒等待。
        // 放行高德官方 Web 服务与高德网页版（无需 Key 的逆地理接口）。
        @JavascriptInterface
        public boolean httpGet(String url) {
            final String u = (url == null ? "" : url.trim());
            boolean okHost = u.startsWith("https://restapi.amap.com/") || u.startsWith("http://restapi.amap.com/")
                    || u.startsWith("https://www.amap.com/") || u.startsWith("https://ditu.amap.com/");
            if (!okHost) {
                evalJs("window.__amapHttp&&window.__amapHttp('')");
                return false;
            }
            new Thread(() -> {
                String body = "";
                try {
                    HttpURLConnection conn = (HttpURLConnection) new URL(u).openConnection();
                    conn.setConnectTimeout(4000);
                    conn.setReadTimeout(6000);
                    conn.setInstanceFollowRedirects(true);
                    conn.setRequestProperty("Cache-Control", "no-cache");
                    conn.setRequestProperty("Accept", "application/json,text/plain,*/*");
                    conn.setRequestProperty("User-Agent",
                            "Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36");
                    int code = conn.getResponseCode();
                    if (code == 200) {
                        java.io.ByteArrayOutputStream buf = new java.io.ByteArrayOutputStream();
                        java.io.InputStream in = conn.getInputStream();
                        byte[] b = new byte[8192];
                        int n, total = 0;
                        while ((n = in.read(b)) > 0) {
                            total += n;
                            if (total > 1024 * 1024) throw new IllegalStateException("resp too large");
                            buf.write(b, 0, n);
                        }
                        in.close();
                        body = buf.toString("UTF-8");
                    }
                } catch (Exception e) {
                    body = "";
                }
                final String fb = body;
                evalJs("window.__amapHttp&&window.__amapHttp(" + org.json.JSONObject.quote(fb) + ")");
            }, "http-get").start();
            return true;
        }

        // 校时：读 HTTP Date 响应头拿秒级网络时间。WebView 跨域读不到 Date，
        // 且天气 API 的 current.time 是 15 分钟粒度，都不能当精确时间用
        @JavascriptInterface
        public boolean httpDate(String url) {
            final String u = (url == null ? "" : url.trim());
            if (!u.startsWith("https://www.baidu.com") && !u.startsWith("https://www.qq.com")) {
                evalJs("window.__netDate&&window.__netDate('')");
                return false;
            }
            new Thread(() -> {
                String iso = "";
                HttpURLConnection conn = null;
                try {
                    conn = (HttpURLConnection) new URL(u).openConnection();
                    conn.setRequestMethod("GET");
                    conn.setConnectTimeout(6000);
                    conn.setReadTimeout(6000);
                    conn.setInstanceFollowRedirects(true);
                    conn.setRequestProperty("Cache-Control", "no-cache");
                    conn.connect();
                    long d = conn.getDate();   // 服务器 Date 响应头，秒级精度
                    if (d > 0) {
                        java.text.SimpleDateFormat f = new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", java.util.Locale.US);
                        f.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
                        iso = f.format(new java.util.Date(d));
                    }
                } catch (Exception e) {
                    iso = "";
                } finally {
                    if (conn != null) conn.disconnect();
                }
                final String v = iso;
                evalJs("window.__netDate&&window.__netDate(" + org.json.JSONObject.quote(v) + ")");
            }, "http-date").start();
            return true;
        }

        // ---- 在线升级 ----
        // 当前版本：网页设置里显示真实版本，也用于本地比对兜底
        @JavascriptInterface
        public String appVersion() {
            try {
                android.content.pm.PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
                return pi.versionCode + "|" + pi.versionName;
            } catch (Exception e) { return "0|0.0"; }
        }

        // 拉取在线升级清单：任意 https/http 地址，回传 window.__manifestHttp(body)
        @JavascriptInterface
        public boolean fetchManifest(String url) {
            final String u = (url == null ? "" : url.trim());
            if (!u.startsWith("https://") && !u.startsWith("http://")) {
                evalJs("window.__manifestHttp&&window.__manifestHttp('')");
                return false;
            }
            new Thread(() -> {
                String body = "";
                try {
                    HttpURLConnection conn = (HttpURLConnection) new URL(u).openConnection();
                    conn.setConnectTimeout(9000);
                    conn.setReadTimeout(9000);
                    conn.setInstanceFollowRedirects(true);
                    conn.setRequestProperty("Cache-Control", "no-cache");
                    int code = conn.getResponseCode();
                    if (code != 200) throw new IllegalStateException("HTTP " + code);
                    java.io.ByteArrayOutputStream buf = new java.io.ByteArrayOutputStream();
                    InputStream in = conn.getInputStream();
                    byte[] b = new byte[8192];
                    int n, total = 0;
                    while ((n = in.read(b)) > 0) {
                        total += n;
                        if (total > 256 * 1024) throw new IllegalStateException("清单过大");
                        buf.write(b, 0, n);
                    }
                    in.close(); conn.disconnect();
                    body = buf.toString("UTF-8");
                } catch (Exception e) { body = ""; }
                final String fb = body;
                evalJs("window.__manifestHttp&&window.__manifestHttp(" + org.json.JSONObject.quote(fb) + ")");
            }, "manifest-fetch").start();
            return true;
        }

        // 下载 APK 到应用缓存目录，流式写盘 + 进度回调。
        // 回传 window.__updateEvent({t:'progress'|'downloaded'|'fail',...})
        @JavascriptInterface
        public boolean downloadApk(String url) {
            final String u = (url == null ? "" : url.trim());
            if (!u.startsWith("https://") && !u.startsWith("http://")) {
                evalJs("window.__updateEvent&&window.__updateEvent({t:'fail',msg:'下载地址无效'})");
                return false;
            }
            new Thread(() -> {
                File target = null;
                try {
                    HttpURLConnection conn = (HttpURLConnection) new URL(u).openConnection();
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(20000);
                    conn.setInstanceFollowRedirects(true);
                    conn.setRequestProperty("Cache-Control", "no-cache");
                    int code = conn.getResponseCode();
                    if (code != 200) throw new IllegalStateException("HTTP " + code);
                    long total = conn.getContentLength();
                    File dir = new File(getCacheDir(), "update");
                    if (!dir.exists()) dir.mkdirs();
                    File tmp = new File(dir, "app-new.apk");
                    File fin = new File(dir, "app-update.apk");
                    if (fin.exists()) fin.delete();
                    InputStream in = conn.getInputStream();
                    FileOutputStream out = new FileOutputStream(tmp);
                    byte[] buf = new byte[16384];
                    long got = 0;
                    int n;
                    int lastPct = -1;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n);
                        got += n;
                        if (got > 200L * 1024 * 1024) throw new IllegalStateException("安装包超过 200MB");
                        if (total > 0) {
                            int pct = (int) (got * 100 / total);
                            if (pct - lastPct >= 2 || pct == 100) {
                                lastPct = pct;
                                evalJs("window.__updateEvent&&window.__updateEvent({t:'progress',pct:" + pct + "})");
                            }
                        }
                    }
                    out.flush(); out.close(); in.close(); conn.disconnect();
                    if (got < 1024) throw new IllegalStateException("安装包不完整");
                    if (!tmp.renameTo(fin)) { if (!fin.exists()) throw new IllegalStateException("无法保存安装包"); }
                    target = fin;
                    evalJs("window.__updateEvent&&window.__updateEvent({t:'downloaded',size:" + got + "})");
                } catch (Exception e) {
                    evalJs("window.__updateEvent&&window.__updateEvent({t:'fail',msg:"
                        + org.json.JSONObject.quote(e.getMessage() == null ? "下载失败" : e.getMessage()) + "})");
                }
            }, "apk-download").start();
            return true;
        }

        // 判断是否允许安装未知来源（Android 8+）。前端据此决定是弹系统授权页还是直接安装
        @JavascriptInterface
        public boolean canInstall() {
            return Build.VERSION.SDK_INT < Build.VERSION_CODES.O || getPackageManager().canRequestPackageInstalls();
        }

        // 请求「安装未知应用」权限：跳系统设置页，用户授权后回来再点安装
        @JavascriptInterface
        public void requestInstall() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                try {
                    Intent it = new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getPackageName()));
                    it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(it);
                } catch (Exception e) {
                    Intent it = new Intent(android.provider.Settings.ACTION_SECURITY_SETTINGS);
                    it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(it);
                }
            }
        }

        // 拉起系统安装器。FileProvider 已在 Manifest 配好 cache-path
        @JavascriptInterface
        public boolean installApk() {
            try {
                File apk = new File(new File(getCacheDir(), "update"), "app-update.apk");
                if (!apk.exists() || apk.length() < 1024) {
                    evalJs("window.__updateEvent&&window.__updateEvent({t:'fail',msg:'安装包不存在，请先下载'})");
                    return false;
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getPackageManager().canRequestPackageInstalls()) {
                    evalJs("window.__updateEvent&&window.__updateEvent({t:'needPerm'})");
                    return false;
                }
                Uri uri = FileProvider.getUriForFile(MainActivity.this, getPackageName() + ".fileprovider", apk);
                Intent it = new Intent(Intent.ACTION_VIEW);
                it.setDataAndType(uri, "application/vnd.android.package-archive");
                it.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(it);
                return true;
            } catch (Exception e) {
                evalJs("window.__updateEvent&&window.__updateEvent({t:'fail',msg:"
                    + org.json.JSONObject.quote(e.getMessage() == null ? "安装失败" : e.getMessage()) + "})");
                return false;
            }
        }

        // ---- 团队 ----
        @JavascriptInterface
        public void teamCreate(String name) { cloud.teamCreate(name); }

        @JavascriptInterface
        public void teamJoin(String code) { cloud.teamJoin(code); }

        @JavascriptInterface
        public void teamInfo() { cloud.teamInfo(); }

        @JavascriptInterface
        public void teamLeave() { cloud.teamLeave(); }

        @JavascriptInterface
        public void teamSync(boolean on) { cloud.teamSync(on); }

        @JavascriptInterface
        public void listTeam(String token, int max) { cloud.listTeam(token, max); }

        // ---- 用量 ----
        @JavascriptInterface
        public void usage() { cloud.usage(); }

        // ---- 录像分片 ----
        @JavascriptInterface
        public void recStart(String name, String mime) { cloud.recStart(name, mime); }

        @JavascriptInterface
        public void recChunk(String base64) { cloud.recChunk(base64); }

        @JavascriptInterface
        public void recFinish() { cloud.recFinish(); }

        @JavascriptInterface
        public void recAbort() { cloud.recAbort(); }
    }

    /** 本机网盘：不登录也能存、也能看，照片留在应用私有目录。 */
    public class LocalBridge {
        @JavascriptInterface
        public void save(String base64, String name, boolean alsoGallery) {
            local.save(base64, name, alsoGallery);
        }

        @JavascriptInterface
        public void list() { local.list(); }

        @JavascriptInterface
        public void thumb(String name) { local.thumb(name); }

        @JavascriptInterface
        public void read(String name) { local.read(name); }

        @JavascriptInterface
        public void delete(String name) { local.delete(name); }

        @JavascriptInterface
        public void export(String name) { local.export(name); }

        @JavascriptInterface
        public void clear() { local.clear(); }

        @JavascriptInterface
        public void stats() { local.stats(); }

        @JavascriptInterface
        public void deleteMany(String namesJson) { local.deleteMany(namesJson); }

        // 录像分片直写：边录边追加落盘，避免整段视频 base64 一次过桥
        @JavascriptInterface
        public void videoStart(String name, boolean alsoGallery) { local.videoStart(name, alsoGallery); }

        @JavascriptInterface
        public void videoChunk(String base64) { local.videoChunk(base64); }

        @JavascriptInterface
        public void videoFinish() { local.videoFinish(); }

        @JavascriptInterface
        public void videoAbort() { local.videoAbort(); }
    }

    /** 供云端下载后直接落相册（WebView 里 fetch 预签名 URL 会被 CORS 拦）。 */
    boolean saveToGallery(byte[] bytes, String name, String mime) {
        return saver != null && saver.saveBytes(bytes, name, mime);
    }

    public class MediaSaver {
        @JavascriptInterface
        public boolean saveFile(String base64, String name, String mime) {
            try {
                return saveBytes(Base64.getDecoder().decode(base64), name, mime);
            } catch (Exception e) {
                return false;
            }
        }

        public boolean saveBytes(byte[] bytes, String name, String mime) {
            try {
                OutputStream out;
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues cv = new ContentValues();
                    cv.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                    cv.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                    cv.put(MediaStore.MediaColumns.RELATIVE_PATH,
                            mime.startsWith("video") ? Environment.DIRECTORY_MOVIES + "/水印相机"
                                                      : Environment.DIRECTORY_PICTURES + "/水印相机");
                    Uri uri = getContentResolver().insert(
                            mime.startsWith("video") ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI
                                                      : MediaStore.Images.Media.EXTERNAL_CONTENT_URI, cv);
                    if (uri == null) return false;
                    out = getContentResolver().openOutputStream(uri);
                } else {
                    File dir = new File(Environment.getExternalStorageDirectory(),
                            mime.startsWith("video") ? "Movies/水印相机" : "Pictures/水印相机");
                    if (!dir.exists()) dir.mkdirs();
                    out = new FileOutputStream(new File(dir, name));
                }
                if (out == null) return false;
                out.write(bytes);
                out.close();
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public void toast(String msg) {
            runOnUiThread(() -> Toast.makeText(MainActivity.this, msg, Toast.LENGTH_SHORT).show());
        }

        @JavascriptInterface
        public boolean requestCameraPermission() {
            if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.CAMERA)
                    == PackageManager.PERMISSION_GRANTED) return true;
            runOnUiThread(() -> {
                ActivityCompat.requestPermissions(MainActivity.this,
                        new String[]{Manifest.permission.CAMERA}, REQ);
                Toast.makeText(MainActivity.this, "请允许使用相机后再次点击快门", Toast.LENGTH_LONG).show();
            });
            return false;
        }

        // 网页侧确认后真正退出
        @JavascriptInterface
        public void exitApp() {
            runOnUiThread(MainActivity.this::finish);
        }

        // 网页侧的定位兜底入口
        @JavascriptInterface
        public boolean requestLocation() {
            if (!hasLocationPermission()) {
                runOnUiThread(MainActivity.this::requestGeoPerms);
                return false;
            }
            runOnUiThread(MainActivity.this::requestNativeLocation);
            return true;
        }

        // 网页侧本轮定位结束（精点已落地 / 精化窗口到期）：立刻停掉原生连续监听，省电
        @JavascriptInterface
        public void stopLocation() {
            runOnUiThread(MainActivity.this::stopNativeLocation);
        }
    }

    // 美颜人脸定位：返回两眼连线中点、瞳距（均按画面归一化），前端据此做大眼/瘦脸与面部加权
    public class BeautyBridge {
        @JavascriptInterface
        public String detectFace(String dataUrl) {
            Bitmap rgb = null;
            try {
                if (dataUrl == null) return "{\"ok\":false}";
                int idx = dataUrl.indexOf("base64,");
                String b64 = idx >= 0 ? dataUrl.substring(idx + 7) : dataUrl;
                byte[] bytes = Base64.getDecoder().decode(b64);
                Bitmap src = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
                if (src == null) return "{\"ok\":false}";
                int max = 480;
                float k = Math.min(1f, max / (float) Math.max(src.getWidth(), src.getHeight()));
                int w = Math.max(2, Math.round(src.getWidth() * k));
                int h = Math.max(2, Math.round(src.getHeight() * k));
                Bitmap scaled = Bitmap.createScaledBitmap(src, w, h, true);
                if (scaled != src) src.recycle();
                rgb = scaled.copy(Bitmap.Config.RGB_565, false);
                if (rgb == null) return "{\"ok\":false}";
                scaled.recycle();
                // 多张人脸时挑最大的一张（瞳距最大＝离镜头最近的主体），避免抓到背景小脸
                FaceDetector fd = new FaceDetector(rgb.getWidth(), rgb.getHeight(), 5);
                FaceDetector.Face[] faces = new FaceDetector.Face[5];
                int n = fd.findFaces(rgb, faces);
                FaceDetector.Face best = null;
                if (n > 0) {
                    for (int i = 0; i < n; i++) {
                        FaceDetector.Face f = faces[i];
                        if (f == null) continue;
                        if (best == null || f.eyesDistance() > best.eyesDistance()) best = f;
                    }
                }
                if (best == null) return "{\"ok\":false}";
                PointF mid = new PointF();
                best.getMidPoint(mid);
                float eyes = best.eyesDistance();
                float conf = best.confidence();
                if (eyes <= 1f || mid.x <= 0f || mid.y <= 0f) return "{\"ok\":false}";
                return "{\"ok\":true,\"cx\":" + (mid.x / rgb.getWidth())
                        + ",\"cy\":" + (mid.y / rgb.getHeight())
                        + ",\"eyeDist\":" + (eyes / rgb.getWidth())
                        + ",\"conf\":" + conf + ",\"count\":" + Math.max(1, n) + "}";
            } catch (Throwable t) {
                return "{\"ok\":false}";
            } finally {
                try { if (rgb != null) rgb.recycle(); } catch (Throwable ignored) { }
            }
        }
    }
}
