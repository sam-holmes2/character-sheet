package uk.samholmes.charactersheet;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Read-only Google Drive v3 client matching {@code src/adapters/driveOpTransport.ts}.
 * Never writes to Drive from background workers.
 */
public final class DriveOpReader {

    private static final String V3 = "https://www.googleapis.com/drive/v3/files";
    private static final String CHECKPOINT_PATH = "character-sheet-v2.json";
    private static final long SHARD_OVERLAP_BEFORE_CHECKPOINT_MS = 24L * 3_600_000L;

    public interface TokenProvider {
        String getToken() throws Exception;
        void clearToken(String token) throws Exception;
    }

    public static final class HttpResponse {

        public final int status;
        public final String body;

        public HttpResponse(int status, String body) {
            this.status = status;
            this.body = body;
        }
    }

    public interface HttpTransport {
        HttpResponse get(String url, String accessToken) throws IOException;
    }

    public static final class DriveMeta {

        public final String id;
        public final String createdTime;
        public final String modifiedTime;
        public final String version;
        public final String csPath;

        public DriveMeta(String id, String createdTime, String modifiedTime, String version, String csPath) {
            this.id = id;
            this.createdTime = createdTime;
            this.modifiedTime = modifiedTime;
            this.version = version;
            this.csPath = csPath;
        }
    }

    public static final class DriveSnapshot {

        public final boolean changed;
        public final String driveStamp;
        public final String checkpointJson;
        public final List<String> shardTexts;

        public DriveSnapshot(boolean changed, String driveStamp, String checkpointJson, List<String> shardTexts) {
            this.changed = changed;
            this.driveStamp = driveStamp;
            this.checkpointJson = checkpointJson;
            this.shardTexts = shardTexts;
        }

        public static DriveSnapshot unchanged(String driveStamp) {
            return new DriveSnapshot(false, driveStamp, null, Collections.<String>emptyList());
        }
    }

    public static final class DriveApiException extends IOException {

        public final int status;

        public DriveApiException(int status, String message) {
            super("Drive HTTP " + status + (message != null && !message.isEmpty() ? ": " + message : ""));
            this.status = status;
        }
    }

    private final TokenProvider tokenProvider;
    private final HttpTransport http;

    public DriveOpReader(TokenProvider tokenProvider) {
        this(tokenProvider, new DefaultHttpTransport());
    }

    public DriveOpReader(TokenProvider tokenProvider, HttpTransport http) {
        this.tokenProvider = tokenProvider;
        this.http = http;
    }

    /**
     * Checks Drive metadata first; if {@code driveStamp} matches {@code lastStamp}, returns immediately
     * without downloading checkpoint or shard bodies.
     */
    public DriveSnapshot fetchSnapshot(String root, String lastStamp, long nowMs) throws Exception {
        String effectiveRoot = (root == null || root.trim().isEmpty()) ? "Character Sheet" : root.trim();
        List<DriveMeta> checkpoints = find(effectiveRoot, "checkpoint", CHECKPOINT_PATH);
        DriveMeta checkpoint = checkpoints.isEmpty() ? null : checkpoints.get(0);
        List<DriveMeta> shards = find(effectiveRoot, "shard", null);

        String stamp = computeDriveStamp(checkpoint, shards);
        if (lastStamp != null && stamp.equals(lastStamp)) {
            return DriveSnapshot.unchanged(stamp);
        }

        String checkpointJson = checkpoint != null ? downloadText(checkpoint.id) : null;
        Long cutoffMs = null;
        if (checkpoint != null) {
            Long cpModMs = RemoteSheetReconciler.parseIsoTimestampMs(checkpoint.modifiedTime);
            long recentFloor = nowMs - SHARD_OVERLAP_BEFORE_CHECKPOINT_MS;
            cutoffMs = cpModMs != null ? Math.min(cpModMs - SHARD_OVERLAP_BEFORE_CHECKPOINT_MS, recentFloor) : recentFloor;
        }

        List<String> shardTexts = new ArrayList<>();
        for (DriveMeta shard : shards) {
            if (cutoffMs != null) {
                Long modMs = RemoteSheetReconciler.parseIsoTimestampMs(shard.modifiedTime);
                if (modMs != null && modMs < cutoffMs) continue;
            }
            String text = downloadText(shard.id);
            if (text != null && !text.isEmpty()) {
                shardTexts.add(text);
            }
        }
        return new DriveSnapshot(true, stamp, checkpointJson, shardTexts);
    }

    static String computeDriveStamp(DriveMeta checkpoint, List<DriveMeta> shards) {
        StringBuilder sb = new StringBuilder();
        if (checkpoint != null) {
            sb.append("cp:")
                .append(checkpoint.id)
                .append('|')
                .append(checkpoint.modifiedTime)
                .append('|')
                .append(checkpoint.version);
        } else {
            sb.append("cp:none");
        }
        List<DriveMeta> sorted = new ArrayList<>(shards);
        Collections.sort(
            sorted,
            new Comparator<DriveMeta>() {
                @Override
                public int compare(DriveMeta a, DriveMeta b) {
                    return a.id.compareTo(b.id);
                }
            }
        );
        for (DriveMeta s : sorted) {
            sb.append(";s:").append(s.id).append('|').append(s.modifiedTime).append('|').append(s.version);
        }
        return sb.toString();
    }

    private List<DriveMeta> find(String root, String kind, String path) throws Exception {
        StringBuilder q = new StringBuilder();
        q.append("trashed = false and ")
            .append(propHas("csRoot", root))
            .append(" and ")
            .append(propHas("csKind", kind));
        if (path != null) {
            q.append(" and ").append(propHas("csPath", path));
        }

        List<DriveMeta> out = new ArrayList<>();
        String pageToken = "";
        do {
            StringBuilder url = new StringBuilder(V3);
            url.append("?q=").append(encode(q.toString()));
            url.append("&fields=").append(encode("nextPageToken,files(id,createdTime,modifiedTime,version,properties)"));
            url.append("&spaces=drive&pageSize=1000");
            if (!pageToken.isEmpty()) {
                url.append("&pageToken=").append(encode(pageToken));
            }
            HttpResponse res = requestWithAuth(url.toString());
            JSONObject page = new JSONObject(res.body);
            JSONArray files = page.optJSONArray("files");
            if (files != null) {
                for (int i = 0; i < files.length(); i++) {
                    JSONObject f = files.optJSONObject(i);
                    if (f == null) continue;
                    JSONObject props = f.optJSONObject("properties");
                    out.add(
                        new DriveMeta(
                            f.optString("id", ""),
                            f.optString("createdTime", ""),
                            f.optString("modifiedTime", ""),
                            f.optString("version", ""),
                            props != null ? props.optString("csPath", "") : ""
                        )
                    );
                }
            }
            pageToken = page.optString("nextPageToken", "");
        } while (!pageToken.isEmpty());

        Collections.sort(
            out,
            new Comparator<DriveMeta>() {
                @Override
                public int compare(DriveMeta a, DriveMeta b) {
                    int cmp = a.createdTime.compareTo(b.createdTime);
                    return cmp != 0 ? cmp : a.id.compareTo(b.id);
                }
            }
        );
        return out;
    }

    private String downloadText(String fileId) throws Exception {
        String url = V3 + "/" + encode(fileId) + "?alt=media";
        return requestWithAuth(url).body;
    }

    private HttpResponse requestWithAuth(String url) throws Exception {
        String token = tokenProvider.getToken();
        HttpResponse res = http.get(url, token);
        if (res.status == 401) {
            tokenProvider.clearToken(token);
            String refreshed = tokenProvider.getToken();
            res = http.get(url, refreshed);
        }
        if (res.status < 200 || res.status >= 300) {
            String snippet = res.body != null && res.body.length() > 200 ? res.body.substring(0, 200) : res.body;
            throw new DriveApiException(res.status, snippet);
        }
        return res;
    }

    private static String propHas(String key, String value) {
        return "properties has { key=" + quote(key) + " and value=" + quote(value) + " }";
    }

    private static String quote(String s) {
        return "'" + s.replace("\\", "\\\\").replace("'", "\\'") + "'";
    }

    private static String encode(String s) {
        try {
            return URLEncoder.encode(s, "UTF-8").replace("+", "%20");
        } catch (Exception e) {
            return s;
        }
    }

    private static final class DefaultHttpTransport implements HttpTransport {

        @Override
        public HttpResponse get(String urlStr, String accessToken) throws IOException {
            HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(10_000);
            conn.setReadTimeout(15_000);
            conn.setUseCaches(false);
            conn.setRequestProperty("Authorization", "Bearer " + accessToken);
            conn.setRequestProperty("Cache-Control", "no-store");
            try {
                int status = conn.getResponseCode();
                InputStream stream = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                String body = stream != null ? readAll(stream) : "";
                return new HttpResponse(status, body);
            } finally {
                conn.disconnect();
            }
        }

        private static String readAll(InputStream in) throws IOException {
            try (InputStream stream = in; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buf = new byte[4096];
                int n;
                while ((n = stream.read(buf)) != -1) {
                    out.write(buf, 0, n);
                }
                return new String(out.toByteArray(), StandardCharsets.UTF_8);
            }
        }
    }
}
