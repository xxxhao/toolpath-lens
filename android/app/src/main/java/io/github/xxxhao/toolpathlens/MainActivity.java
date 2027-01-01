package io.github.xxxhao.toolpathlens;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

/**
 * 刀路速览 Android 离线壳：内置 dist 静态资源（含 OCR WASM 与模型），不依赖外部浏览器或网络。
 * 通过 WebViewAssetLoader 等价方式（shouldInterceptRequest）把 https://appassets.androidplatform.net/assets/
 * 映射到 APK assets，并补齐 WebView 中的文件/相机选择与导出桥。
 */
public class MainActivity extends Activity {
    private static final String APP_HOST = "appassets.androidplatform.net";
    private static final String START_URL = "https://appassets.androidplatform.net/assets/public/index.html";
    private static final int REQ_FILE = 1001;
    private static final int REQ_CAMERA = 1002;

    private WebView webView;
    private ValueCallback<Uri[]> fileCallback;
    private Uri cameraUri;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(0xFF081016);
        getWindow().setNavigationBarColor(0xFF081016);

        webView = new WebView(this);
        webView.setBackgroundColor(0xFF081016);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setTextZoom(100);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setUserAgentString(settings.getUserAgentString() + " ToolpathLensAndroid/0.2.0");

        webView.addJavascriptInterface(new NativeBridge(), "ToolpathNative");
        webView.setWebViewClient(new LocalContentClient());
        webView.setWebChromeClient(new FileChooserChromeClient());
        setContentView(webView);

        if (savedInstanceState == null || webView.restoreState(savedInstanceState) == null) {
            webView.loadUrl(START_URL);
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) webView.saveState(outState);
    }

    @Override
    protected void onDestroy() {
        if (fileCallback != null) {
            fileCallback.onReceiveValue(null);
            fileCallback = null;
        }
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    /** 把 https://appassets.androidplatform.net/assets/... 映射到 APK 内的 assets。 */
    private class LocalContentClient extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (uri == null || !APP_HOST.equals(uri.getHost())) return null;
            String path = uri.getPath();
            if (path == null) return null;
            if (path.equals("/") || path.equals("/assets") || path.equals("/assets/")
                    || path.equals("/assets/public") || path.equals("/assets/public/")) {
                path = "/assets/public/index.html";
            }
            if (!path.startsWith("/assets/")) return null;
            String assetPath = path.substring("/assets/".length());
            if (assetPath.contains("..")) return null;
            try {
                // AAPT 会把 assets 中以 .gz 结尾的文件自动解压并去掉扩展名；
                // 因此 Android 资源目录中把语言模型另存为 eng.traineddata.gz.bin，
                // 这里对 .gz 的请求自动映射到同名 .bin，保持 gzip 内容不变。
                InputStream in = null;
                if (assetPath.endsWith(".gz")) {
                    try {
                        in = getAssets().open(assetPath + ".bin");
                    } catch (IOException ignored) {
                        in = null;
                    }
                }
                if (in == null) in = getAssets().open(assetPath);
                Map<String, String> headers = new HashMap<>();
                headers.put("Cache-Control", "no-cache");
                headers.put("Access-Control-Allow-Origin", "https://appassets.androidplatform.net");
                headers.put("X-Content-Type-Options", "nosniff");
                return new WebResourceResponse(mimeTypeOf(assetPath), encodingOf(assetPath), 200, "OK", headers, in);
            } catch (IOException e) {
                return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", new HashMap<>(),
                        new ByteArrayInputStream("Not found".getBytes(StandardCharsets.UTF_8)));
            }
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (uri != null && APP_HOST.equals(uri.getHost())) return false;
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
            } catch (Exception ignored) {
                // 没有可处理外部链接的 App 时忽略。
            }
            return true;
        }
    }

    /** Android WebView 默认不会打开 <input type=file>；这里接管拍照与相册/文件选择。 */
    private class FileChooserChromeClient extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (fileCallback != null) fileCallback.onReceiveValue(null);
            fileCallback = callback;
            try {
                if (params != null && params.isCaptureEnabled()) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Images.Media.DISPLAY_NAME, "toolpath_lens_" + System.currentTimeMillis() + ".jpg");
                    values.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
                    cameraUri = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                    if (cameraUri == null) throw new IOException("无法创建拍照文件");
                    Intent takePicture = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                    takePicture.putExtra(MediaStore.EXTRA_OUTPUT, cameraUri);
                    takePicture.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivityForResult(takePicture, REQ_CAMERA);
                } else {
                    boolean wantsImage = false;
                    String[] accepts = params == null ? null : params.getAcceptTypes();
                    if (accepts != null) {
                        for (String accept : accepts) {
                            if (accept != null && accept.toLowerCase().contains("image")) wantsImage = true;
                        }
                    }
                    Intent pick = new Intent(Intent.ACTION_GET_CONTENT);
                    pick.addCategory(Intent.CATEGORY_OPENABLE);
                    pick.setType(wantsImage ? "image/*" : "*/*");
                    startActivityForResult(Intent.createChooser(pick, "选择程序照片或程序文件"), REQ_FILE);
                }
                return true;
            } catch (Exception e) {
                fileCallback = null;
                callback.onReceiveValue(null);
                cameraUri = null;
                Toast.makeText(MainActivity.this, "无法打开选择器：" + e.getMessage(), Toast.LENGTH_LONG).show();
                return false;
            }
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE || requestCode == REQ_CAMERA) {
            ValueCallback<Uri[]> callback = fileCallback;
            fileCallback = null;
            Uri[] results = null;
            Uri pendingCamera = cameraUri;
            cameraUri = null;
            if (callback != null) {
                if (resultCode == RESULT_OK) {
                    if (requestCode == REQ_CAMERA) {
                        if (pendingCamera != null) results = new Uri[]{pendingCamera};
                    } else if (data != null) {
                        ClipData clip = data.getClipData();
                        if (clip != null && clip.getItemCount() > 0) {
                            results = new Uri[clip.getItemCount()];
                            for (int i = 0; i < clip.getItemCount(); i++) results[i] = clip.getItemAt(i).getUri();
                        } else if (data.getData() != null) {
                            results = new Uri[]{data.getData()};
                        }
                    }
                } else if (requestCode == REQ_CAMERA && pendingCamera != null) {
                    try {
                        getContentResolver().delete(pendingCamera, null, null);
                    } catch (Exception ignored) {
                        // 清理未完成的相机占位文件失败不影响结果。
                    }
                }
                callback.onReceiveValue(results);
                return;
            }
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    /** 只暴露保存文本文件的方法给网页（导出 .nc）。 */
    public class NativeBridge {
        @JavascriptInterface
        public String saveTextFile(String name, String content) {
            return saveTextToDownloads(name, content);
        }
    }

    private String saveTextToDownloads(String name, String content) {
        String safe = name == null ? "" : name.trim();
        if (safe.isEmpty()) safe = "program.nc";
        safe = safe.replaceAll("[\\\\/:*?\"<>|]", "_");
        Uri uri = null;
        try {
            ContentValues values = new ContentValues();
            values.put(MediaStore.Downloads.DISPLAY_NAME, safe);
            // 使用通用二进制 MIME，避免 MediaProvider 按 text/plain 给 .nc 追加 .txt。
            values.put(MediaStore.Downloads.MIME_TYPE, "application/octet-stream");
            values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/ToolpathLens");
            values.put(MediaStore.Downloads.IS_PENDING, 1);
            uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri == null) return "导出失败：无法创建下载文件";
            try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                if (out == null) throw new IOException("无法写入下载文件");
                out.write((content == null ? "" : content).getBytes(StandardCharsets.UTF_8));
                out.flush();
            }
            values.clear();
            values.put(MediaStore.Downloads.IS_PENDING, 0);
            getContentResolver().update(uri, values, null, null);
            return "已导出到 下载/ToolpathLens/" + safe;
        } catch (Exception e) {
            if (uri != null) {
                try { getContentResolver().delete(uri, null, null); } catch (Exception ignored) { }
            }
            String detail = e.getMessage() == null ? "未知错误" : e.getMessage();
            return "导出失败：" + detail;
        }
    }

    private static String mimeTypeOf(String path) {
        String p = path.toLowerCase();
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "application/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".html") || p.endsWith(".htm")) return "text/html";
        if (p.endsWith(".json") || p.endsWith(".webmanifest")) return "application/json";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".ico")) return "image/x-icon";
        if (p.endsWith(".woff2")) return "font/woff2";
        if (p.endsWith(".woff")) return "font/woff";
        if (p.endsWith(".ttf")) return "font/ttf";
        if (p.endsWith(".wasm")) return "application/wasm";
        if (p.endsWith(".gz")) return "application/gzip";
        if (p.endsWith(".txt")) return "text/plain";
        return "application/octet-stream";
    }

    private static String encodingOf(String path) {
        String mime = mimeTypeOf(path);
        if (mime.startsWith("text/") || mime.equals("application/javascript") || mime.equals("application/json") || mime.equals("image/svg+xml")) {
            return "utf-8";
        }
        return null;
    }
}
