package uk.samholmes.charactersheet;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.Test;

public class DriveOpReaderTest {

    @Test
    public void skipsBodyDownloadsWhenStampMatchesAndRetries401Once() throws Exception {
        final List<String> urls = new ArrayList<>();
        final List<String> clearedTokens = new ArrayList<>();
        final Map<String, String> responses = new HashMap<>();

        responses.put("cp_list", "{\"files\":[{\"id\":\"cp1\",\"createdTime\":\"2026-12-19T08:00:00.000Z\",\"modifiedTime\":\"2026-12-19T17:00:00.000Z\",\"version\":\"7\",\"properties\":{\"csPath\":\"character-sheet-v2.json\"}}]}");
        responses.put("shard_list", "{\"files\":[{\"id\":\"s_new\",\"createdTime\":\"2026-12-19T09:00:00.000Z\",\"modifiedTime\":\"2026-12-19T17:05:00.000Z\",\"version\":\"3\",\"properties\":{\"csPath\":\"ops/dmac/2026-12.jsonl\"}},{\"id\":\"s_old\",\"createdTime\":\"2026-11-01T09:00:00.000Z\",\"modifiedTime\":\"2026-11-30T09:00:00.000Z\",\"version\":\"1\",\"properties\":{\"csPath\":\"ops/dmac/2026-11.jsonl\"}}]}");
        responses.put("cp1", "{\"v\":1,\"enc\":\"none\",\"payload\":{\"sheet\":{}}}");
        responses.put("s_new", "{\"line\":1}\n");

        final int[] tokenSeq = new int[] { 0 };
        DriveOpReader reader = new DriveOpReader(
            new DriveOpReader.TokenProvider() {
                @Override
                public String getToken() {
                    tokenSeq[0] += 1;
                    return "tok" + tokenSeq[0];
                }

                @Override
                public void clearToken(String token) {
                    clearedTokens.add(token);
                }
            },
            new DriveOpReader.HttpTransport() {
                @Override
                public DriveOpReader.HttpResponse get(String url, String accessToken) {
                    urls.add(accessToken + " " + url);
                    if ("tok1".equals(accessToken)) {
                        return new DriveOpReader.HttpResponse(401, "expired");
                    }
                    if (url.contains("csKind%27%20and%20value%3D%27checkpoint")) {
                        return new DriveOpReader.HttpResponse(200, responses.get("cp_list"));
                    }
                    if (url.contains("csKind%27%20and%20value%3D%27shard")) {
                        return new DriveOpReader.HttpResponse(200, responses.get("shard_list"));
                    }
                    if (url.contains("/cp1?alt=media")) {
                        return new DriveOpReader.HttpResponse(200, responses.get("cp1"));
                    }
                    if (url.contains("/s_new?alt=media")) {
                        return new DriveOpReader.HttpResponse(200, responses.get("s_new"));
                    }
                    return new DriveOpReader.HttpResponse(404, "unexpected: " + url);
                }
            }
        );

        long nowMs = RemoteSheetReconciler.parseIsoTimestampMs("2026-12-19T17:10:00.000Z");
        DriveOpReader.DriveSnapshot first = reader.fetchSnapshot("Character Sheet", null, nowMs);
        assertTrue(first.changed);
        assertEquals(responses.get("cp1"), first.checkpointJson);
        assertEquals(1, first.shardTexts.size());
        assertEquals("{\"line\":1}\n", first.shardTexts.get(0));
        assertEquals(1, clearedTokens.size());
        assertEquals("tok1", clearedTokens.get(0));

        urls.clear();
        DriveOpReader.DriveSnapshot second = reader.fetchSnapshot("Character Sheet", first.driveStamp, nowMs);
        assertFalse(second.changed);
        // Only the 2 metadata list calls should run when stamp is unchanged.
        assertEquals(2, urls.size());
    }
}
