package com.zhuangwei.watermarkcam;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;

/**
 * 极简 S3 客户端：PUT / GET / DELETE / ListObjectsV2 / 预签名 GET，
 * 签名严格按 AWS Signature V4 实现。
 *
 * 为什么不用 JS 里的 fetch：
 *   1) WebView 的 origin 是 https://localhost，直传会触发 CORS 预检，桶上没配规则就必然失败；
 *   2) 大文件 base64 过 JS 桥要占两三倍内存；
 *   3) 放原生线程里跑，切到后台、锁屏也能把队列传完。
 *
 * 这个类刻意不 import 任何 android.*，方便在桌面上用 javac 单独跑签名用例。
 */
public final class S3Client {

    public static final class Result {
        public final boolean ok;
        public final int code;
        public final String message;
        public final String url;
        public final String body;

        Result(boolean ok, int code, String message, String url, String body) {
            this.ok = ok;
            this.code = code;
            this.message = message;
            this.url = url;
            this.body = body;
        }

        static Result fail(int code, String msg) { return new Result(false, code, msg, null, null); }
        static Result ok(int code, String url, String body) { return new Result(true, code, "ok", url, body); }
    }

    /** 上传进度回调，pct 为 0~100。 */
    public interface Progress { void onProgress(int pct); }

    /** 列表里的一条对象。 */
    public static final class Item {
        public final String key;
        public final long size;
        public final String lastModified;
        Item(String key, long size, String lastModified) {
            this.key = key; this.size = size; this.lastModified = lastModified;
        }
    }

    /** 一次列举的结果。 */
    public static final class Listing {
        public final List<Item> items = new ArrayList<>();
        public final List<String> prefixes = new ArrayList<>();
        public String nextToken;
        public boolean truncated;
        public boolean ok;
        public String message = "ok";
    }

    private static final char[] HEX = "0123456789abcdef".toCharArray();
    // 百分号编码必须用大写十六进制（AWS SigV4 规范），写成小写会直接 403
    private static final char[] HEX_UP = "0123456789ABCDEF".toCharArray();
    private static final String ALGORITHM = "AWS4-HMAC-SHA256";
    private static final String SERVICE = "s3";
    private static final String EMPTY_HASH = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
    private static final String UNSIGNED = "UNSIGNED-PAYLOAD";

    private S3Client() { }

    /** 上传一个文件。publicBase 为空则不返回访问地址。 */
    public static Result putFile(String endpoint, String region, String bucket,
                                 String ak, String sk, String key,
                                 File file, String contentType, String publicBase) {
        return putFile(endpoint, region, bucket, ak, sk, key, file, contentType, publicBase, null);
    }

    /** 上传一个文件，带进度回调。 */
    public static Result putFile(String endpoint, String region, String bucket,
                                 String ak, String sk, String key,
                                 File file, String contentType, String publicBase, Progress cb) {
        if (file == null || !file.isFile()) return Result.fail(-1, "文件不存在");
        return exec("PUT", endpoint, region, bucket, ak, sk, key, null, null, file,
                contentType, publicBase, cb);
    }

    /** 上传一小段字节（用于 JSON 用户记录）。 */
    public static Result putBytes(String endpoint, String region, String bucket,
                                  String ak, String sk, String key,
                                  byte[] body, String contentType, String publicBase) {
        return exec("PUT", endpoint, region, bucket, ak, sk, key, null, body, null,
                contentType, publicBase, null);
    }

    /** 读一个对象。不存在时 ok=false、code=404。 */
    public static Result getText(String endpoint, String region, String bucket,
                                 String ak, String sk, String key) {
        return exec("GET", endpoint, region, bucket, ak, sk, key, null, null, null, null, null, null);
    }

    /** 把对象下载到本地文件（用于生成缩略图）。 */
    public static Result getToFile(String endpoint, String region, String bucket,
                                   String ak, String sk, String key, File out) {
        HttpURLConnection conn = null;
        try {
            if (out == null) return Result.fail(-1, "输出文件为空");
            String scheme = endpoint.startsWith("http://") ? "http" : "https";
            String host = hostOf(endpoint);
            String path = "/" + bucket + "/" + uriEncode(key == null ? "" : key, false);

            SimpleDateFormat f = new SimpleDateFormat("yyyyMMdd'T'HHmmss'Z'", Locale.US);
            f.setTimeZone(TimeZone.getTimeZone("UTC"));
            String amzDate = f.format(new Date());
            String region2 = (region == null || region.trim().isEmpty()) ? "eu" : region;

            List<String[]> headers = new ArrayList<>();
            headers.add(new String[]{"host", host});
            headers.add(new String[]{"x-amz-content-sha256", EMPTY_HASH});
            headers.add(new String[]{"x-amz-date", amzDate});
            String auth = authorization("GET", path, "", headers, EMPTY_HASH, amzDate, region2, ak, sk);

            URL url = new URL(scheme + "://" + host + path);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(60000);
            conn.setRequestProperty("x-amz-content-sha256", EMPTY_HASH);
            conn.setRequestProperty("x-amz-date", amzDate);
            conn.setRequestProperty("Authorization", auth);

            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) {
                if (code == 404) return new Result(false, 404, "对象不存在（404）", null, null);
                return Result.fail(code, friendly(code, readAll(conn.getErrorStream())));
            }
            File parent = out.getParentFile();
            if (parent != null && !parent.exists()) parent.mkdirs();
            try (InputStream in = conn.getInputStream();
                 OutputStream os = new java.io.FileOutputStream(out)) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
            }
            return Result.ok(code, null, null);
        } catch (Exception e) {
            return Result.fail(-1, describe(e));
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    /** 删除一个对象。 */
    public static Result delete(String endpoint, String region, String bucket,
                                String ak, String sk, String key) {
        return exec("DELETE", endpoint, region, bucket, ak, sk, key, null, null, null, null, null, null);
    }

    /** 用同一条链路探活：写一个几十字节的探针对象，成功即视为配置可用。 */
    public static Result test(String endpoint, String region, String bucket,
                              String ak, String sk, String prefix) {
        String p = trimSlash(prefix == null ? "" : prefix);
        String key = (p.isEmpty() ? "" : p + "/") + "_probe/" + System.currentTimeMillis() + ".txt";
        return putBytes(endpoint, region, bucket, ak, sk, key,
                "watermark-camera-probe".getBytes(StandardCharsets.UTF_8), "text/plain", null);
    }

    // ===== ListObjectsV2 =====

    /**
     * 列举对象。token 为空表示第一页。
     * 返回结果里 items 只含真正的对象，目录占位（以 / 结尾）会被跳过。
     */
    public static Listing list(String endpoint, String region, String bucket,
                               String ak, String sk, String prefix, String token, int maxKeys) {
        Listing out = new Listing();
        List<String[]> q = new ArrayList<>();
        q.add(new String[]{"list-type", "2"});
        q.add(new String[]{"max-keys", String.valueOf(maxKeys <= 0 ? 200 : Math.min(maxKeys, 1000))});
        if (prefix != null && !prefix.isEmpty()) q.add(new String[]{"prefix", prefix});
        if (token != null && !token.isEmpty()) q.add(new String[]{"continuation-token", token});

        Result r = exec("GET", endpoint, region, bucket, ak, sk, "", q, null, null, null, null, null);
        if (!r.ok) { out.ok = false; out.message = r.message; return out; }
        return parseListing(r.body == null ? "" : r.body);
    }

    /** 解析 ListBucketResult。抽成独立方法，方便脱离网络单测。 */
    public static Listing parseListing(String xml) {
        Listing out = new Listing();
        out.ok = true;
        // 分块取 <Contents>...</Contents>
        int p = 0;
        while (true) {
            int s = xml.indexOf("<Contents>", p);
            if (s < 0) break;
            int e = xml.indexOf("</Contents>", s);
            if (e < 0) break;
            String blk = xml.substring(s, e);
            String k = tag(blk, "Key");
            String sz = tag(blk, "Size");
            String lm = tag(blk, "LastModified");
            if (k != null && !k.endsWith("/")) {
                long size = 0;
                try { size = Long.parseLong(sz == null ? "0" : sz.trim()); } catch (Exception ignore) { }
                out.items.add(new Item(k, size, lm == null ? "" : lm));
            }
            p = e + 11;
        }
        // 公共前缀（目录）
        p = 0;
        while (true) {
            int s = xml.indexOf("<CommonPrefixes>", p);
            if (s < 0) break;
            int e = xml.indexOf("</CommonPrefixes>", s);
            if (e < 0) break;
            String pre = tag(xml.substring(s, e), "Prefix");
            if (pre != null) out.prefixes.add(pre);
            p = e + 17;
        }
        String trunc = tag(xml, "IsTruncated");
        out.truncated = trunc != null && "true".equalsIgnoreCase(trunc.trim());
        out.nextToken = tag(xml, "NextContinuationToken");
        return out;
    }

    // ===== 预签名 GET =====

    /**
     * 生成一个有时效的 GET 直链。WebView 里 &lt;img src&gt; 不受 CORS 限制，
     * 所以不公开桶也能看图，而且不用把几 MB 图片 base64 过桥。
     */
    public static String presignGet(String endpoint, String region, String bucket,
                                    String ak, String sk, String key, int expiresSec) {
        try {
            if (endpoint == null || endpoint.trim().isEmpty()) return null;
            String scheme = endpoint.startsWith("http://") ? "http" : "https";
            String path = "/" + bucket + "/" + uriEncode(key == null ? "" : key, false);
            return presignPath(scheme + "://" + hostOf(endpoint), region, ak, sk, path, expiresSec, null);
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * 按完整 URL 与路径签名，amzDate 传 null 用当前时间。
     * 单独抽出来是为了能拿 AWS 官方预签名向量做对照测试。
     */
    public static String presignPath(String baseUrl, String region, String ak, String sk,
                              String path, int expiresSec, String amzDateOverride) {
        try {
            if (region == null || region.trim().isEmpty()) region = "eu";
            int exp = Math.max(60, Math.min(expiresSec <= 0 ? 3600 : expiresSec, 604800));

            String scheme = baseUrl.startsWith("http://") ? "http" : "https";
            String host = hostOf(baseUrl);

            String amzDate = amzDateOverride;
            if (amzDate == null) {
                SimpleDateFormat f = new SimpleDateFormat("yyyyMMdd'T'HHmmss'Z'", Locale.US);
                f.setTimeZone(TimeZone.getTimeZone("UTC"));
                amzDate = f.format(new Date());
            }
            String dateStamp = amzDate.substring(0, 8);
            String scope = dateStamp + "/" + region + "/" + SERVICE + "/aws4_request";
            String credential = ak + "/" + scope;

            List<String[]> q = new ArrayList<>();
            q.add(new String[]{"X-Amz-Algorithm", ALGORITHM});
            q.add(new String[]{"X-Amz-Credential", credential});
            q.add(new String[]{"X-Amz-Date", amzDate});
            q.add(new String[]{"X-Amz-Expires", String.valueOf(exp)});
            q.add(new String[]{"X-Amz-SignedHeaders", "host"});
            String cq = canonicalQuery(q);

            String canonicalRequest = "GET\n" + path + "\n" + cq + "\n"
                    + "host:" + host + "\n\n" + "host\n" + UNSIGNED;
            String stringToSign = ALGORITHM + "\n" + amzDate + "\n" + scope + "\n"
                    + sha256Hex(canonicalRequest.getBytes(StandardCharsets.UTF_8));
            String sig = hex(hmac(signingKey(sk, dateStamp, region), stringToSign));

            return scheme + "://" + host + path + "?" + cq + "&X-Amz-Signature=" + sig;
        } catch (Exception e) {
            return null;
        }
    }

    // ===== 核心请求 =====

    private static Result exec(String method, String endpoint, String region, String bucket,
                               String ak, String sk, String key, List<String[]> query,
                               byte[] body, File bodyFile, String contentType,
                               String publicBase, Progress cb) {
        HttpURLConnection conn = null;
        try {
            if (endpoint == null || endpoint.trim().isEmpty()) return Result.fail(-1, "未配置 Endpoint");
            if (bucket == null || bucket.trim().isEmpty()) return Result.fail(-1, "未配置 Bucket");
            if (ak == null || ak.trim().isEmpty() || sk == null || sk.trim().isEmpty()) {
                return Result.fail(-1, "未配置 Access Key");
            }
            if (region == null || region.trim().isEmpty()) region = "eu";
            if (key == null) key = "";

            String scheme = endpoint.startsWith("http://") ? "http" : "https";
            String host = hostOf(endpoint);
            String path = "/" + bucket + "/" + uriEncode(key, false);
            String cq = query == null ? "" : canonicalQuery(query);

            String bodyHash = body != null ? sha256Hex(body)
                    : (bodyFile != null ? sha256Hex(bodyFile) : EMPTY_HASH);
            long len = body != null ? body.length : (bodyFile != null ? bodyFile.length() : 0);

            SimpleDateFormat f = new SimpleDateFormat("yyyyMMdd'T'HHmmss'Z'", Locale.US);
            f.setTimeZone(TimeZone.getTimeZone("UTC"));
            String amzDate = f.format(new Date());

            List<String[]> headers = new ArrayList<>();
            if (contentType != null) headers.add(new String[]{"content-type", contentType});
            headers.add(new String[]{"host", host});
            headers.add(new String[]{"x-amz-content-sha256", bodyHash});
            headers.add(new String[]{"x-amz-date", amzDate});

            String authorization = authorization(method, path, cq, headers, bodyHash, amzDate, region, ak, sk);

            URL url = new URL(scheme + "://" + host + path + (cq.isEmpty() ? "" : "?" + cq));
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod(method);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout("PUT".equals(method) ? 180000 : 30000);
            conn.setRequestProperty("x-amz-content-sha256", bodyHash);
            conn.setRequestProperty("x-amz-date", amzDate);
            conn.setRequestProperty("Authorization", authorization);
            if (contentType != null) conn.setRequestProperty("Content-Type", contentType);

            if ("PUT".equals(method)) {
                conn.setDoOutput(true);
                conn.setFixedLengthStreamingMode(len);
                try (OutputStream out = conn.getOutputStream()) {
                    if (body != null) {
                        out.write(body);
                        if (cb != null) cb.onProgress(100);
                    } else {
                        try (InputStream in = new FileInputStream(bodyFile)) {
                            byte[] buf = new byte[64 * 1024];
                            int n;
                            long done = 0, lastPct = -1;
                            while ((n = in.read(buf)) > 0) {
                                out.write(buf, 0, n);
                                done += n;
                                if (cb != null && len > 0) {
                                    int pct = (int) (done * 100 / len);
                                    if (pct != lastPct) { lastPct = pct; cb.onProgress(pct); }
                                }
                            }
                        }
                    }
                    out.flush();
                }
            }

            int code = conn.getResponseCode();
            if (code >= 200 && code < 300) {
                String respBody = readAll(conn.getInputStream());
                String pub = (publicBase == null || publicBase.trim().isEmpty())
                        ? null : trimSlash(publicBase) + "/" + uriEncode(key, false);
                return Result.ok(code, pub, respBody);
            }
            String msg = readAll(conn.getErrorStream());
            if (code == 404) return new Result(false, 404, "对象不存在（404）", null, null);
            return Result.fail(code, friendly(code, msg));
        } catch (Exception e) {
            return Result.fail(-1, describe(e));
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    // ===== 签名基础件 =====

    /** 无 query 的兼容重载（单元测试用）。 */
    public static String authorization(String method, String path, List<String[]> headers,
                                       String payloadHash, String amzDate,
                                       String region, String ak, String sk) throws Exception {
        return authorization(method, path, "", headers, payloadHash, amzDate, region, ak, sk);
    }

    /**
     * 生成 Authorization 头。单独抽出来是为了能用 AWS 官方测试向量做对照，
     * 签名错一位在真机上只会表现为 403，极难定位。
     */
    public static String authorization(String method, String path, String canonicalQuery,
                                       List<String[]> headers,
                                       String payloadHash, String amzDate,
                                       String region, String ak, String sk) throws Exception {
        // 参与签名的头必须按名字字典序排列
        List<String[]> sorted = new ArrayList<>(headers);
        sorted.sort((a, b) -> a[0].compareTo(b[0]));

        StringBuilder ch = new StringBuilder();
        StringBuilder sh = new StringBuilder();
        for (String[] h : sorted) {
            ch.append(h[0]).append(':').append(h[1].trim()).append('\n');
            if (sh.length() > 0) sh.append(';');
            sh.append(h[0]);
        }
        String signedHeaders = sh.toString();

        String canonicalRequest = method + "\n" + path + "\n" + (canonicalQuery == null ? "" : canonicalQuery)
                + "\n" + ch + "\n" + signedHeaders + "\n" + payloadHash;

        String dateStamp = amzDate.substring(0, 8);
        String scope = dateStamp + "/" + region + "/" + SERVICE + "/aws4_request";
        String stringToSign = ALGORITHM + "\n" + amzDate + "\n" + scope + "\n"
                + sha256Hex(canonicalRequest.getBytes(StandardCharsets.UTF_8));

        String signature = hex(hmac(signingKey(sk, dateStamp, region), stringToSign));
        return ALGORITHM + " Credential=" + ak + "/" + scope
                + ", SignedHeaders=" + signedHeaders
                + ", Signature=" + signature;
    }

    /**
     * 规范查询串：按编码后的名字排序，键值都要 RFC3986 编码。
     * 顺序错了或斜杠没编码成 %2F 都会 403。
     */
    public static String canonicalQuery(List<String[]> params) {
        List<String[]> list = new ArrayList<>();
        for (String[] p : params) list.add(new String[]{uriEncode(p[0], true), uriEncode(p[1], true)});
        list.sort((a, b) -> a[0].compareTo(b[0]));
        StringBuilder sb = new StringBuilder();
        for (String[] p : list) {
            if (sb.length() > 0) sb.append('&');
            sb.append(p[0]).append('=').append(p[1]);
        }
        return sb.toString();
    }

    private static byte[] signingKey(String secret, String dateStamp, String region) throws Exception {
        byte[] kDate = hmac(("AWS4" + secret).getBytes(StandardCharsets.UTF_8), dateStamp);
        byte[] kRegion = hmac(kDate, region);
        byte[] kService = hmac(kRegion, SERVICE);
        return hmac(kService, "aws4_request");
    }

    private static byte[] hmac(byte[] key, String data) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(key, "HmacSHA256"));
        return mac.doFinal(data.getBytes(StandardCharsets.UTF_8));
    }

    public static String sha256Hex(byte[] data) throws Exception {
        return hex(MessageDigest.getInstance("SHA-256").digest(data));
    }

    public static String sha256Hex(File file) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(file)) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
        }
        return hex(md.digest());
    }

    private static String hex(byte[] bytes) {
        char[] out = new char[bytes.length * 2];
        for (int i = 0; i < bytes.length; i++) {
            int b = bytes[i] & 0xFF;
            out[i * 2] = HEX[b >> 4];
            out[i * 2 + 1] = HEX[b & 0x0F];
        }
        return new String(out);
    }

    /** RFC 3986：只保留 A-Za-z0-9-_.~，其余按 UTF-8 字节转 %XX（大写）。 */
    public static String uriEncode(String s, boolean encodeSlash) {
        StringBuilder sb = new StringBuilder();
        for (byte bb : s.getBytes(StandardCharsets.UTF_8)) {
            int b = bb & 0xFF;
            char c = (char) b;
            boolean keep = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')
                    || c == '-' || c == '_' || c == '.' || c == '~'
                    || (c == '/' && !encodeSlash);
            if (keep) sb.append(c);
            else sb.append('%').append(HEX_UP[b >> 4]).append(HEX_UP[b & 0x0F]);
        }
        return sb.toString();
    }

    public static String hostOf(String endpoint) {
        String s = endpoint.trim();
        int i = s.indexOf("://");
        if (i >= 0) s = s.substring(i + 3);
        int slash = s.indexOf('/');
        if (slash >= 0) s = s.substring(0, slash);
        return s;
    }

    public static String trimSlash(String s) {
        String v = s == null ? "" : s.trim();
        while (v.startsWith("/")) v = v.substring(1);
        while (v.endsWith("/")) v = v.substring(0, v.length() - 1);
        return v;
    }

    // ===== 极简 XML 取值（不引第三方库） =====

    private static String tag(String block, String name) {
        if (block == null) return null;
        int s = block.indexOf("<" + name + ">");
        if (s < 0) return null;
        s += name.length() + 2;
        int e = block.indexOf("</" + name + ">", s);
        if (e < 0) return null;
        return unescape(block.substring(s, e));
    }

    /**
     * 单遍扫描解 XML 实体。必须单遍：先替换 &amp; 会把 &amp;#20013; 里的
     * 数字实体误当成真字符，顺序错了中文文件名就会变成乱码。
     */
    private static String unescape(String s) {
        if (s.indexOf('&') < 0) return s;
        StringBuilder sb = new StringBuilder(s.length());
        int i = 0, n = s.length();
        while (i < n) {
            char c = s.charAt(i);
            if (c != '&') { sb.append(c); i++; continue; }
            int semi = s.indexOf(';', i);
            if (semi < 0 || semi - i > 10) { sb.append(c); i++; continue; }
            String ent = s.substring(i + 1, semi);
            if (ent.equals("amp")) sb.append('&');
            else if (ent.equals("lt")) sb.append('<');
            else if (ent.equals("gt")) sb.append('>');
            else if (ent.equals("quot")) sb.append('"');
            else if (ent.equals("apos")) sb.append('\'');
            else if (ent.startsWith("#")) {
                try {
                    int cp = ent.startsWith("#x") || ent.startsWith("#X")
                            ? Integer.parseInt(ent.substring(2), 16)
                            : Integer.parseInt(ent.substring(1));
                    sb.appendCodePoint(cp);
                } catch (Exception e) {
                    sb.append('&').append(ent).append(';');
                }
            } else {
                sb.append('&').append(ent).append(';');
            }
            i = semi + 1;
        }
        return sb.toString();
    }

    private static String readAll(InputStream in) {
        if (in == null) return "";
        try (InputStream i = in) {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = i.read(buf)) > 0) bos.write(buf, 0, n);
            return bos.toString("UTF-8");
        } catch (Exception e) {
            return "";
        }
    }

    private static String friendly(int code, String body) {
        String detail = body == null ? "" : body.trim();
        // 只取 <Message> 里的内容，避免整段 XML 糊在提示里
        String m = tag(detail, "Message");
        String tail = m != null ? "：" + m : (detail.isEmpty() ? "" : "：" + trim(detail, 160));
        switch (code) {
            case 401:
            case 403: return "密钥或权限不对（" + code + "）" + tail;
            case 400: return "请求被拒绝（400）" + tail;
            case 404: return "桶不存在或名字写错（404）" + tail;
            default:  return "请求失败（" + code + "）" + tail;
        }
    }

    private static String trim(String s, int n) {
        return s.length() <= n ? s : s.substring(0, n);
    }

    private static String describe(Exception e) {
        String m = e.getMessage();
        if (m == null) m = e.getClass().getSimpleName();
        if (m.contains("Unable to resolve host") || m.contains("UnknownHost")) return "域名解析失败，检查网络或 Endpoint";
        if (m.contains("timed out") || m.contains("timeout")) return "连接超时，检查网络";
        if (m.contains("SSL") || m.contains("Cert")) return "HTTPS 握手失败，检查 Endpoint 是否为 https";
        return m;
    }
}
