import com.zhuangwei.watermarkcam.S3Client;

import java.util.ArrayList;
import java.util.List;

/** 新增能力：预签名 URL、ListObjectsV2 解析、规范查询串。 */
public class S3ExtraTest {

    static int pass = 0, fail = 0;

    public static void main(String[] args) {
        String ak = "AKIAIOSFODNN7EXAMPLE";
        String sk = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY";

        // ---- 1. AWS 官方预签名向量（Using Query Parameters 示例）----
        String url = S3Client.presignPath("https://examplebucket.s3.amazonaws.com", "us-east-1",
                ak, sk, "/test.txt", 86400, "20130524T000000Z");
        check("预签名 URL 结构", url != null && url.startsWith(
                "https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256"), url);
        check("预签名 Credential 编码", url != null && url.contains(
                "X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request"), "有 %2F");
        check("预签名 Signature 与官方向量一致", url != null && url.endsWith(
                "&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404"), url);

        // ---- 2. 规范查询串：按名字排序 + 值编码 ----
        List<String[]> q = new ArrayList<>();
        q.add(new String[]{"prefix", "watermark/A1024/2026 12/"});
        q.add(new String[]{"list-type", "2"});
        q.add(new String[]{"continuation-token", "1ueGcxLPRx/abc+d=="});
        q.add(new String[]{"max-keys", "100"});
        String cq = S3Client.canonicalQuery(q);
        check("查询串按名字排序", cq.startsWith("continuation-token="), cq);
        check("查询串空格编码为 %20", cq.contains("2026%2012"), cq);
        check("查询串斜杠编码为 %2F", cq.contains("watermark%2FA1024%2F2026%2012%2F"), cq);
        check("查询串加号编码为 %2B", cq.contains("%2B"), cq);
        check("查询串等号编码为 %3D", cq.contains("%3D%3D"), cq);

        // ---- 3. ListBucketResult 解析 ----
        String xml = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"
                + "<ListBucketResult xmlns=\"http://s3.amazonaws.com/doc/2006-03-01/\">\n"
                + "  <Name>unicom-zw-photos</Name>\n"
                + "  <Prefix>watermark/A1024/</Prefix>\n"
                + "  <KeyCount>2</KeyCount>\n"
                + "  <MaxKeys>200</MaxKeys>\n"
                + "  <IsTruncated>true</IsTruncated>\n"
                + "  <NextContinuationToken>1b2c3d4e</NextContinuationToken>\n"
                + "  <Contents>\n"
                + "    <Key>watermark/A1024/20261209/ZW_A1024_160817.jpg</Key>\n"
                + "    <LastModified>2026-12-09T08:08:17.000Z</LastModified>\n"
                + "    <ETag>&quot;abc&quot;</ETag>\n"
                + "    <Size>1843200</Size>\n"
                + "  </Contents>\n"
                + "  <Contents>\n"
                + "    <Key>watermark/A1024/20261209/&#20013;&#25991;&amp;&#27979;&#35797;.mp4</Key>\n"
                + "    <LastModified>2026-12-09T08:10:02.000Z</LastModified>\n"
                + "    <Size>52428800</Size>\n"
                + "  </Contents>\n"
                + "  <Contents>\n"
                + "    <Key>watermark/A1024/20261209/</Key>\n"
                + "    <Size>0</Size>\n"
                + "  </Contents>\n"
                + "</ListBucketResult>";

        S3Client.Listing ls = S3Client.parseListing(xml);
        check("解析条数（跳过目录占位）", ls.items.size() == 2, "得到 " + ls.items.size());
        check("解析 Key", ls.items.size() > 0
                && ls.items.get(0).key.equals("watermark/A1024/20261209/ZW_A1024_160817.jpg"),
                ls.items.isEmpty() ? "-" : ls.items.get(0).key);
        check("解析 Size", ls.items.size() > 0 && ls.items.get(0).size == 1843200L,
                ls.items.isEmpty() ? "-" : String.valueOf(ls.items.get(0).size));
        check("解析 LastModified", ls.items.size() > 0
                && ls.items.get(0).lastModified.startsWith("2026-12-09T08:08:17"),
                ls.items.isEmpty() ? "-" : ls.items.get(0).lastModified);
        check("中文与 &amp; 反转义", ls.items.size() > 1
                && ls.items.get(1).key.equals("watermark/A1024/20261209/中文&测试.mp4"),
                ls.items.size() > 1 ? ls.items.get(1).key : "-");
        check("解析 IsTruncated", ls.truncated, String.valueOf(ls.truncated));
        check("解析 NextContinuationToken", "1b2c3d4e".equals(ls.nextToken), String.valueOf(ls.nextToken));

        // ---- 4. 空列表 ----
        S3Client.Listing empty = S3Client.parseListing(
                "<ListBucketResult><Name>b</Name><KeyCount>0</KeyCount>"
                        + "<IsTruncated>false</IsTruncated></ListBucketResult>");
        check("空列表不报错", empty.ok && empty.items.isEmpty() && !empty.truncated, "ok");

        System.out.println("\n通过 " + pass + " / 失败 " + fail);
        if (fail > 0) System.exit(1);
    }

    static void check(String name, boolean ok, String detail) {
        if (ok) { pass++; System.out.println("  PASS  " + name); }
        else { fail++; System.out.println("  FAIL  " + name + "  →  " + detail); }
    }
}
