import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import com.zhuangwei.watermarkcam.S3Client;

import java.io.File;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.Map;

/**
 * 起一个假 S3 服务，走一遍真实 HTTP 链路：
 * 上传、读回、404、路径编码、错误码映射。
 * 签名算法本身由 S3SignTest 用 AWS 官方向量保证，这里验证的是「请求怎么发的」。
 */
public class S3E2ETest {

    static final Map<String, byte[]> store = new HashMap<>();
    static final Map<String, String> seen = new HashMap<>();
    static int pass = 0, fail = 0;

    public static void main(String[] args) throws Exception {
        HttpServer srv = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        srv.createContext("/", S3E2ETest::handle);
        srv.start();
        int port = srv.getAddress().getPort();
        String ep = "http://127.0.0.1:" + port;
        String bucket = "zw-bucket";
        String ak = "AKIATESTTESTTEST0001";
        String sk = "secretsecretsecretsecretsecret00";

        // 1) 上传一张假图（带中文名，验证百分号编码）
        File tmp = File.createTempFile("zwtest", ".jpg");
        byte[] img = new byte[300 * 1024];
        new java.util.Random(7).nextBytes(img);
        Files.write(tmp.toPath(), img);
        String key = "watermark/A1024/20261209/水印 照片+1.jpg";

        S3Client.Result r1 = S3Client.putFile(ep, "eu", bucket, ak, sk, key, tmp, "image/jpeg", "https://cdn.example.com");
        check("PUT 成功", r1.ok, true);
        check("PUT 返回公开链接", r1.url, "https://cdn.example.com/watermark/A1024/20261209/%E6%B0%B4%E5%8D%B0%20%E7%85%A7%E7%89%87%2B1.jpg");

        String gotPath = seen.get("path");
        check("路径按 path-style 拼装", gotPath,
                "/zw-bucket/watermark/A1024/20261209/%E6%B0%B4%E5%8D%B0%20%E7%85%A7%E7%89%87%2B1.jpg");

        byte[] stored = store.get(gotPath);
        check("服务端收到完整字节", stored != null && stored.length == img.length, true);
        check("x-amz-content-sha256 与实际内容一致",
                seen.get("sha"), sha256(stored));
        check("Authorization 带正确 scope",
                seen.get("auth").contains("Credential=" + ak + "/") && seen.get("auth").contains("/eu/s3/aws4_request"), true);
        check("SignedHeaders 顺序正确",
                seen.get("auth").contains("SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date"), true);
        check("Content-Type 传到了服务端", seen.get("ct"), "image/jpeg");

        // 2) 读回 JSON 记录（账号用的就是这条路径）
        byte[] user = "{\"uid\":\"A1024\",\"name\":\"张伟\"}".getBytes(StandardCharsets.UTF_8);
        S3Client.putBytes(ep, "eu", bucket, ak, sk, "_auth/users/abc.json", user, "application/json", null);
        S3Client.Result r2 = S3Client.getText(ep, "eu", bucket, ak, sk, "_auth/users/abc.json");
        check("GET 读到 JSON", r2.ok && r2.body.contains("张伟"), true);

        // 3) 不存在的对象必须返回 404（登录要靠它判断「未注册」）
        S3Client.Result r3 = S3Client.getText(ep, "eu", bucket, ak, sk, "_auth/users/none.json");
        check("不存在的对象返回 404", r3.code, 404);
        check("404 不算成功", r3.ok, false);

        // 4) 403 的错误文案要能看懂
        S3Client.Result r4 = S3Client.putBytes(ep, "eu", bucket, ak, sk, "forbid.txt",
                new byte[]{1}, "text/plain", null);
        check("403 文案含密钥提示", r4.message.contains("密钥或权限不对"), true);

        // 5) 探针
        S3Client.Result r5 = S3Client.test(ep, "eu", bucket, ak, sk, "watermark");
        check("测试连接通过", r5.ok, true);

        tmp.delete();
        srv.stop(0);
        System.out.println("\n通过 " + pass + " / 失败 " + fail);
        if (fail > 0) System.exit(1);
    }

    static void handle(HttpExchange ex) throws java.io.IOException {
        String path = ex.getRequestURI().getRawPath();
        String method = ex.getRequestMethod();
        seen.put("path", path);
        seen.put("auth", String.valueOf(ex.getRequestHeaders().getFirst("Authorization")));
        seen.put("sha", String.valueOf(ex.getRequestHeaders().getFirst("x-amz-content-sha256")));
        seen.put("ct", String.valueOf(ex.getRequestHeaders().getFirst("Content-Type")));

        if (path.endsWith("/forbid.txt")) {
            byte[] b = "{\"error\":\"AccessDenied\"}".getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders(403, b.length);
            try (OutputStream o = ex.getResponseBody()) { o.write(b); }
            return;
        }

        if ("PUT".equals(method)) {
            byte[] body = readAll(ex);
            store.put(path, body);
            ex.sendResponseHeaders(200, -1);
            ex.close();
        } else {
            byte[] body = store.get(path);
            if (body == null) {
                byte[] b = "{\"error\":\"NoSuchKey\"}".getBytes(StandardCharsets.UTF_8);
                ex.sendResponseHeaders(404, b.length);
                try (OutputStream o = ex.getResponseBody()) { o.write(b); }
            } else {
                ex.sendResponseHeaders(200, body.length);
                try (OutputStream o = ex.getResponseBody()) { o.write(body); }
            }
        }
    }

    static byte[] readAll(HttpExchange ex) throws java.io.IOException {
        java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        try (java.io.InputStream in = ex.getRequestBody()) {
            while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
        }
        return bos.toByteArray();
    }

    static String sha256(byte[] data) {
        try {
            byte[] d = MessageDigest.getInstance("SHA-256").digest(data);
            StringBuilder sb = new StringBuilder();
            for (byte b : d) sb.append(String.format("%02x", b));
            return sb.toString();
        } catch (Exception e) { return ""; }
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
