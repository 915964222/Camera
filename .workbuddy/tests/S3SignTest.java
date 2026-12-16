import com.zhuangwei.watermarkcam.S3Client;

import java.util.ArrayList;
import java.util.List;

/**
 * 用 AWS 官方文档里的两个测试向量校验 SigV4 实现。
 * 签名只要错一位，真机上只会看到 403，所以必须在桌面先对死。
 */
public class S3SignTest {

    static int pass = 0, fail = 0;

    public static void main(String[] args) throws Exception {
        String ak = "AKIAIOSFODNN7EXAMPLE";
        String sk = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY";

        // ---- 向量 1：GET Object（AWS S3 API 文档示例）----
        List<String[]> h1 = new ArrayList<>();
        h1.add(new String[]{"host", "examplebucket.s3.amazonaws.com"});
        h1.add(new String[]{"range", "bytes=0-9"});
        h1.add(new String[]{"x-amz-content-sha256", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"});
        h1.add(new String[]{"x-amz-date", "20130524T000000Z"});
        String a1 = S3Client.authorization("GET", "/test.txt", h1,
                "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
                "20130524T000000Z", "us-east-1", ak, sk);
        check("GET Object 签名", a1,
                "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, "
                        + "SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, "
                        + "Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41");

        // ---- 向量 2：PUT Object（含 date 与 x-amz-storage-class）----
        List<String[]> h2 = new ArrayList<>();
        h2.add(new String[]{"date", "Fri, 24 May 2013 00:00:00 GMT"});
        h2.add(new String[]{"host", "examplebucket.s3.amazonaws.com"});
        h2.add(new String[]{"x-amz-content-sha256", "44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072"});
        h2.add(new String[]{"x-amz-date", "20130524T000000Z"});
        h2.add(new String[]{"x-amz-storage-class", "REDUCED_REDUNDANCY"});
        String a2 = S3Client.authorization("PUT", "/test%24file.text", h2,
                "44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072",
                "20130524T000000Z", "us-east-1", ak, sk);
        check("PUT Object 签名", a2,
                "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, "
                        + "SignedHeaders=date;host;x-amz-content-sha256;x-amz-date;x-amz-storage-class, "
                        + "Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd");

        // ---- 向量 3：路径编码 ----
        check("路径编码 ASCII", S3Client.uriEncode("a b+c/d.jpg", false), "a%20b%2Bc/d.jpg");
        check("路径编码中文", S3Client.uriEncode("水印/照片.jpg", false),
                "%E6%B0%B4%E5%8D%B0/%E7%85%A7%E7%89%87.jpg");
        check("host 解析", S3Client.hostOf("https://u3-eu.altare.global/"), "u3-eu.altare.global");
        check("host 带端口", S3Client.hostOf("http://127.0.0.1:9000"), "127.0.0.1:9000");
        check("payload 空串哈希", S3Client.sha256Hex(new byte[0]),
                "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");

        System.out.println("\n通过 " + pass + " / 失败 " + fail);
        if (fail > 0) System.exit(1);
    }

    static void check(String name, String actual, String expect) {
        if (expect.equals(actual)) {
            pass++;
            System.out.println("  PASS  " + name);
        } else {
            fail++;
            System.out.println("  FAIL  " + name);
            System.out.println("        期望: " + expect);
            System.out.println("        实际: " + actual);
        }
    }
}
