import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import com.zhuangwei.watermarkcam.S3Client;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetSocketAddress;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * 假 S3 服务端**独立实现一遍验签**，再让客户端真实发请求。
 *
 * 这是比「字段存在」强得多的验证：只要 canonical request 的拼接、query 排序、
 * 编码大小写、signedHeaders 顺序有任意一处不同，服务端算出的签名就对不上。
 * 真机上这类错误只会表现为 403，很难查。
 */
public class S3ListE2ETest {

    static final String AK = "AKIATESTTESTTEST0001";
    static final String SK = "secretsecretsecretsecretsecret00";
    static final String BUCKET = "zw-bucket";

    static int pass = 0, fail = 0;
    static final List<String> seenQuery = new ArrayList<>();
    static final Map<String, byte[]> store = new HashMap<>();

    public static void main(String[] args) throws Exception {
        store.put("/" + BUCKET + "/watermark/A1024/20261209/ZW_A1024_160817.jpg",
                "IMGDATA".getBytes(StandardCharsets.UTF_8));

        HttpServer srv = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        srv.createContext("/", S3ListE2ETest::handle);
        srv.start();
        int port = srv.getAddress().getPort();
        String ep = "http://127.0.0.1:" + port;

        // ---- 1. ListObjectsV2 第一页 ----
        S3Client.Listing l1 = S3Client.list(ep, "eu", BUCKET, AK, SK, "watermark/A1024/", "", 100);
        check("list 成功", l1.ok, true);
        check("list 解析出 1 条", l1.items.size(), 1);
        check("list key 正确", l1.items.isEmpty() ? "-" : l1.items.get(0).key,
                "watermark/A1024/20261209/ZW_A1024_160817.jpg");
        check("list size 正确", l1.items.isEmpty() ? -1 : l1.items.get(0).size, 7L);
        check("list 时间正确", l1.items.isEmpty() ? "-" : l1.items.get(0).lastModified, "2026-12-09T08:08:17.000Z");
        check("list 有下一页", l1.truncated, true);
        check("list token", l1.nextToken, "tok-page-2");

        String q1 = seenQuery.isEmpty() ? "" : seenQuery.get(0);
        check("query 含 list-type=2", q1.contains("list-type=2"), true);
        check("query 含 prefix", q1.contains("prefix=watermark%2FA1024%2F"), true);
        check("query 含 max-keys", q1.contains("max-keys=100"), true);
        check("query 参数按名字排序", q1.startsWith("list-type=2&max-keys=100&prefix="), true);
        if (!q1.startsWith("list-type=2&max-keys=100&prefix=")) System.out.println("        实际 query: " + q1);

        // ---- 2. 第二页带 continuation-token ----
        S3Client.Listing l2 = S3Client.list(ep, "eu", BUCKET, AK, SK, "watermark/A1024/", "tok-page-2", 100);
        check("第二页成功", l2.ok, true);
        check("第二页无更多", l2.truncated, false);
        String q2 = seenQuery.size() > 1 ? seenQuery.get(1) : "";
        check("token 已编码进 query", q2.contains("continuation-token=tok-page-2"), true);
        check("token 排在最前（字典序）", q2.startsWith("continuation-token="), true);
        if (!q2.startsWith("continuation-token=")) System.out.println("        实际 query: " + q2);

        // ---- 3. 删除对象 ----
        S3Client.Result d1 = S3Client.delete(ep, "eu", BUCKET, AK, SK,
                "watermark/A1024/20261209/ZW_A1024_160817.jpg");
        check("DELETE 成功", d1.ok, true);
        check("DELETE 真的删掉了", store.containsKey("/" + BUCKET + "/watermark/A1024/20261209/ZW_A1024_160817.jpg"), false);

        // ---- 4. 预签名 URL 能被服务端验签 ----
        String pre = S3Client.presignGet(ep, "eu", BUCKET, AK, SK, "watermark/A1024/a.jpg", 600);
        check("预签名 URL 生成", pre != null && pre.contains("X-Amz-Signature="), true);
        HttpURLConnection c = (HttpURLConnection) new URL(pre).openConnection();
        c.setRequestMethod("GET");
        int code = c.getResponseCode();
        check("预签名 GET 通过验签（服务端独立算）", code, 404);   // 对象不存在，但签名合法才会走到 404
        c.disconnect();

        // ---- 5. 预签名被篡改要能识别 ----
        String bad = pre.replace("X-Amz-Expires=600", "X-Amz-Expires=601");
        HttpURLConnection c2 = (HttpURLConnection) new URL(bad).openConnection();
        int code2 = c2.getResponseCode();
        check("篡改有效期后验签失败", code2, 403);
        c2.disconnect();

        // ---- 6. 下载到文件 ----
        store.put("/" + BUCKET + "/watermark/A1024/dl.jpg", "HELLO".getBytes(StandardCharsets.UTF_8));
        java.io.File out = java.io.File.createTempFile("zwdl", ".bin");
        S3Client.Result g = S3Client.getToFile(ep, "eu", BUCKET, AK, SK, "watermark/A1024/dl.jpg", out);
        check("下载到文件成功", g.ok, true);
        check("下载内容正确", new String(java.nio.file.Files.readAllBytes(out.toPath()), StandardCharsets.UTF_8), "HELLO");
        out.delete();

        srv.stop(0);
        System.out.println("\n通过 " + pass + " / 失败 " + fail);
        if (fail > 0) System.exit(1);
    }

    // ================= 假服务端 =================

    static void handle(HttpExchange ex) throws java.io.IOException {
        String method = ex.getRequestMethod();
        String path = ex.getRequestURI().getRawPath();
        String rawQuery = ex.getRequestURI().getRawQuery();
        seenQuery.add(rawQuery == null ? "" : rawQuery);

        boolean okSig = verify(method, path, rawQuery, ex);
        if (!okSig) {
            byte[] b = ("<Error><Code>SignatureDoesNotMatch</Code><Message>签名不匹配</Message></Error>")
                    .getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders(403, b.length);
            try (OutputStream o = ex.getResponseBody()) { o.write(b); }
            return;
        }

        if ("DELETE".equals(method)) {
            store.remove(path);
            ex.sendResponseHeaders(204, -1);
            ex.close();
            return;
        }

        if ("PUT".equals(method)) {
            store.put(path, readAll(ex));
            ex.sendResponseHeaders(200, -1);
            ex.close();
            return;
        }

        // GET：带 list-type 就当列表请求
        Map<String, String> q = parseQuery(rawQuery);
        if ("2".equals(q.get("list-type"))) {
            boolean page2 = q.containsKey("continuation-token");
            String xml;
            if (!page2) {
                xml = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"
                        + "<ListBucketResult xmlns=\"http://s3.amazonaws.com/doc/2006-03-01/\">"
                        + "<Name>" + BUCKET + "</Name>"
                        + "<Prefix>" + q.getOrDefault("prefix", "") + "</Prefix>"
                        + "<KeyCount>1</KeyCount><MaxKeys>100</MaxKeys>"
                        + "<IsTruncated>true</IsTruncated>"
                        + "<NextContinuationToken>tok-page-2</NextContinuationToken>"
                        + "<Contents><Key>watermark/A1024/20261209/ZW_A1024_160817.jpg</Key>"
                        + "<LastModified>2026-12-09T08:08:17.000Z</LastModified>"
                        + "<Size>7</Size></Contents>"
                        + "</ListBucketResult>";
            } else {
                xml = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"
                        + "<ListBucketResult xmlns=\"http://s3.amazonaws.com/doc/2006-03-01/\">"
                        + "<Name>" + BUCKET + "</Name><KeyCount>0</KeyCount>"
                        + "<IsTruncated>false</IsTruncated></ListBucketResult>";
            }
            byte[] b = xml.getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type", "application/xml");
            ex.sendResponseHeaders(200, b.length);
            try (OutputStream o = ex.getResponseBody()) { o.write(b); }
            return;
        }

        byte[] body = store.get(path);
        if (body == null) {
            byte[] b = "<Error><Code>NoSuchKey</Code><Message>不存在</Message></Error>".getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders(404, b.length);
            try (OutputStream o = ex.getResponseBody()) { o.write(b); }
        } else {
            ex.sendResponseHeaders(200, body.length);
            try (OutputStream o = ex.getResponseBody()) { o.write(body); }
        }
    }

    /** 独立验签：支持 Authorization 头与预签名 URL 两种。 */
    static boolean verify(String method, String path, String rawQuery, HttpExchange ex) {
        try {
            Map<String, String> q = parseQuery(rawQuery);

            // --- 预签名分支 ---
            if (q.containsKey("X-Amz-Signature")) {
                String signedHeaders = q.get("X-Amz-SignedHeaders");
                String amzDate = q.get("X-Amz-Date");
                String cred = q.get("X-Amz-Credential");   // 已 URL 解码
                String expect = q.get("X-Amz-Signature");
                if (signedHeaders == null || amzDate == null || cred == null) return false;
                String[] cs = cred.split("/");
                String dateStamp = cs[1], region = cs[2];

                // canonical query：去掉签名项，其余按编码后的形式排序
                List<String> parts = new ArrayList<>();
                for (String kv : (rawQuery == null ? "" : rawQuery).split("&")) {
                    if (kv.isEmpty() || kv.startsWith("X-Amz-Signature=")) continue;
                    parts.add(kv);
                }
                parts.sort(String::compareTo);
                String cq = String.join("&", parts);

                String host = ex.getRequestHeaders().getFirst("Host");
                StringBuilder ch = new StringBuilder();
                for (String h : signedHeaders.split(";")) {
                    String v = "host".equals(h) ? host : ex.getRequestHeaders().getFirst(h);
                    if (v == null) return false;
                    ch.append(h).append(':').append(v.trim()).append('\n');
                }
                String cr = method + "\n" + path + "\n" + cq + "\n" + ch + "\n" + signedHeaders + "\nUNSIGNED-PAYLOAD";
                String scope = dateStamp + "/" + region + "/s3/aws4_request";
                String sts = "AWS4-HMAC-SHA256\n" + amzDate + "\n" + scope + "\n" + sha256Hex(cr);
                return sign(sts, dateStamp, region).equals(expect);
            }

            // --- Authorization 头分支 ---
            String auth = ex.getRequestHeaders().getFirst("Authorization");
            if (auth == null || !auth.startsWith("AWS4-HMAC-SHA256 ")) return false;
            String cred = between(auth, "Credential=", ",");
            String signedHeaders = between(auth, "SignedHeaders=", ",");
            String expect = between(auth, "Signature=", null);
            if (cred == null || signedHeaders == null || expect == null) return false;

            String[] cs = cred.split("/");
            String dateStamp = cs[1], region = cs[2];
            String amzDate = ex.getRequestHeaders().getFirst("x-amz-date");
            String payload = ex.getRequestHeaders().getFirst("x-amz-content-sha256");
            String host = ex.getRequestHeaders().getFirst("Host");

            StringBuilder ch = new StringBuilder();
            for (String h : signedHeaders.split(";")) {
                String v = "host".equals(h) ? host : ex.getRequestHeaders().getFirst(h);
                if (v == null) return false;
                ch.append(h).append(':').append(v.trim()).append('\n');
            }
            String cq = canonicalQuery(rawQuery);
            String cr = method + "\n" + path + "\n" + cq + "\n" + ch + "\n" + signedHeaders + "\n" + payload;
            String scope = dateStamp + "/" + region + "/s3/aws4_request";
            String sts = "AWS4-HMAC-SHA256\n" + amzDate + "\n" + scope + "\n" + sha256Hex(cr);
            return sign(sts, dateStamp, region).equals(expect);
        } catch (Exception e) {
            return false;
        }
    }

    /** 服务端侧的规范查询串：按编码后的名字排序。 */
    static String canonicalQuery(String rawQuery) {
        if (rawQuery == null || rawQuery.isEmpty()) return "";
        List<String> parts = new ArrayList<>();
        for (String kv : rawQuery.split("&")) if (!kv.isEmpty()) parts.add(kv);
        parts.sort(String::compareTo);
        return String.join("&", parts);
    }

    static Map<String, String> parseQuery(String rawQuery) {
        Map<String, String> m = new HashMap<>();
        if (rawQuery == null || rawQuery.isEmpty()) return m;
        for (String kv : rawQuery.split("&")) {
            int i = kv.indexOf('=');
            if (i < 0) continue;
            try {
                m.put(URLDecoder.decode(kv.substring(0, i), "UTF-8"),
                        URLDecoder.decode(kv.substring(i + 1), "UTF-8"));
            } catch (Exception ignored) { }
        }
        return m;
    }

    static String sign(String sts, String dateStamp, String region) throws Exception {
        byte[] k = hmac(("AWS4" + SK).getBytes(StandardCharsets.UTF_8), dateStamp);
        k = hmac(k, region);
        k = hmac(k, "s3");
        k = hmac(k, "aws4_request");
        return hex(hmac(k, sts));
    }

    static byte[] hmac(byte[] key, String data) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(key, "HmacSHA256"));
        return mac.doFinal(data.getBytes(StandardCharsets.UTF_8));
    }

    static String hex(byte[] b) {
        StringBuilder sb = new StringBuilder();
        for (byte x : b) sb.append(String.format("%02x", x));
        return sb.toString();
    }

    static String sha256Hex(String s) throws Exception {
        byte[] d = MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8));
        return hex(d);
    }

    static String between(String s, String from, String to) {
        int i = s.indexOf(from);
        if (i < 0) return null;
        i += from.length();
        if (to == null) return s.substring(i).trim();
        int j = s.indexOf(to, i);
        return j < 0 ? null : s.substring(i, j);
    }

    static byte[] readAll(HttpExchange ex) throws java.io.IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        try (InputStream in = ex.getRequestBody()) {
            while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
        }
        return bos.toByteArray();
    }

    static void check(String name, Object actual, Object expect) {
        boolean ok = String.valueOf(expect).equals(String.valueOf(actual));
        if (ok) { pass++; System.out.println("  PASS  " + name); }
        else {
            fail++;
            System.out.println("  FAIL  " + name);
            System.out.println("        期望: " + expect);
            System.out.println("        实际: " + actual);
        }
    }
}
