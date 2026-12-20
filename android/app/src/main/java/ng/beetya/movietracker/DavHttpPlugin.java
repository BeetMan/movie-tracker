package ng.beetya.movietracker;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.IOException;
import java.util.Iterator;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;

/**
 * WebDAV 同步用的原生 HTTP 插件。
 * Android 系统 HttpURLConnection（CapacitorHttp 底层）只放行标准 HTTP 方法，
 * 而 WebDAV 建目录必须用 MKCOL，在这里用 OkHttp 实现任意方法请求。
 * 传输内容只有加密信封文本，请求/响应体都按字符串传递即可。
 */
@CapacitorPlugin(name = "DavHttp")
public class DavHttpPlugin extends Plugin {

    private final OkHttpClient client = new OkHttpClient.Builder()
        .connectTimeout(30, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .build();
    private final ExecutorService executor = Executors.newCachedThreadPool();

    @PluginMethod
    public void request(final PluginCall call) {
        final String url = call.getString("url");
        final String method = call.getString("method", "GET");
        final String data = call.getString("data");
        final JSObject headers = call.getObject("headers", new JSObject());
        if (url == null) {
            call.reject("url is required");
            return;
        }
        executor.submit(() -> {
            try {
                Request.Builder builder = new Request.Builder().url(url);
                for (Iterator<String> it = headers.keys(); it.hasNext(); ) {
                    String key = it.next();
                    builder.addHeader(key, headers.getString(key, ""));
                }
                RequestBody body = data == null
                    ? null
                    : RequestBody.create(data, MediaType.get("application/octet-stream"));
                builder.method(method.toUpperCase(), body);
                try (Response res = client.newCall(builder.build()).execute()) {
                    JSObject result = new JSObject();
                    result.put("status", res.code());
                    result.put("etag", res.header("ETag"));
                    result.put("data", res.body() == null ? "" : res.body().string());
                    call.resolve(result);
                }
            } catch (IOException | IllegalArgumentException e) {
                call.reject(e.getMessage(), e);
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        executor.shutdownNow();
        super.handleOnDestroy();
    }
}
