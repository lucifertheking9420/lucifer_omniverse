package com.lucifer.omniverse;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.os.CancellationSignal;
import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.GetCredentialException;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.BridgeWebViewClient;
import com.google.android.libraries.identity.googleid.GetGoogleIdOption;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;
import java.util.Locale;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    private static final String LIVE_APP_HOST = "lucifertheking9420.github.io";

    private volatile int currentStatusBarDp = 0;
    private volatile int currentBottomInsetDp = 0;
    private volatile boolean statusBarVisible = true;
    private volatile boolean insetsMeasured = false;
    private volatile boolean offlineAssetFallbackLoaded = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(OfflineDownloaderPlugin.class);
        registerPlugin(AppUpdaterPlugin.class);
        super.onCreate(savedInstanceState);
        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            webView.setBackgroundColor(Color.BLACK);

            WebSettings settings = webView.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
            settings.setJavaScriptCanOpenWindowsAutomatically(false);
            settings.setSupportMultipleWindows(false);
            if (!isNetworkConnected()) {
                settings.setCacheMode(WebSettings.LOAD_CACHE_ELSE_NETWORK);
            } else {
                settings.setCacheMode(WebSettings.LOAD_DEFAULT);
            }

            String ua = settings.getUserAgentString();
            if (ua != null && !ua.isEmpty()) {
                String cleanUa = ua
                    .replace("; wv)", ")")
                    .replace("; wv;", ";")
                    .replace("; wv", "")
                    .replace("wv;", "")
                    .trim();
                settings.setUserAgentString(cleanUa);
            }

            CookieManager cookieManager = CookieManager.getInstance();
            cookieManager.setAcceptCookie(true);
            cookieManager.setAcceptThirdPartyCookies(webView, true);

            WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
            getWindow().setStatusBarColor(Color.BLACK);
            getWindow().setNavigationBarColor(Color.TRANSPARENT);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                getWindow().setStatusBarContrastEnforced(false);
                getWindow().setNavigationBarContrastEnforced(false);
            }
            WindowInsetsControllerCompat insetsController =
                new WindowInsetsControllerCompat(getWindow(), getWindow().getDecorView());
            insetsController.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            insetsController.setAppearanceLightStatusBars(false);
            insetsController.setAppearanceLightNavigationBars(false);

            webView.addJavascriptInterface(new OmniverseInsetsBridge(), "OmniverseAndroid");
            webView.addJavascriptInterface(new OmniverseGoogleAuthBridge(this, webView), "OmniverseGoogleAuth");
            webView.setWebChromeClient(new FullscreenBridgeWebChromeClient(this.bridge, this));
            this.bridge.setWebViewClient(new OmniverseWebViewClient(this.bridge, this));

            if (!isNetworkConnected()) {
                webView.stopLoading();
                webView.loadUrl("https://" + LIVE_APP_HOST + "/lucifer_omniverse/");
            }

            setupWindowInsetsSync(webView);
        }
    }

    private boolean isNetworkConnected() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Network nw = cm.getActiveNetwork();
                if (nw == null) return false;
                NetworkCapabilities caps = cm.getNetworkCapabilities(nw);
                return caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
            }
            android.net.NetworkInfo ni = cm.getActiveNetworkInfo();
            return ni != null && ni.isConnected();
        } catch (Exception ignored) {
            return false;
        }
    }

    private void setupWindowInsetsSync(WebView webView) {
        ViewCompat.setOnApplyWindowInsetsListener(webView, (v, windowInsets) -> {
            boolean barVisible = windowInsets.isVisible(WindowInsetsCompat.Type.statusBars());
            Insets topInsets = barVisible
                ? windowInsets.getInsets(WindowInsetsCompat.Type.statusBars() | WindowInsetsCompat.Type.displayCutout())
                : Insets.NONE;
            Insets navInsets = windowInsets.getInsets(WindowInsetsCompat.Type.navigationBars());
            float density = getResources().getDisplayMetrics().density;
            int topDp = density > 0 ? Math.round(topInsets.top / density) : 0;
            int bottomDp = density > 0 ? Math.round(navInsets.bottom / density) : 0;

            currentStatusBarDp = Math.max(0, topDp);
            currentBottomInsetDp = Math.max(0, bottomDp);
            statusBarVisible = barVisible;
            insetsMeasured = true;

            pushInsetsToWebView(webView);
            return ViewCompat.onApplyWindowInsets(v, windowInsets);
        });
        ViewCompat.requestApplyInsets(webView);
    }

    private void pushInsetsToWebView(WebView webView) {
        if (webView == null) return;
        final String js =
            "window.__omniverseApplyNativeInsets && window.__omniverseApplyNativeInsets(" +
            currentStatusBarDp + ", " + currentBottomInsetDp + ", " + statusBarVisible + ");";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    private class OmniverseInsetsBridge {
        @JavascriptInterface
        public int getStatusBarHeight() {
            return currentStatusBarDp;
        }

        @JavascriptInterface
        public int getBottomInsetHeight() {
            return currentBottomInsetDp;
        }

        @JavascriptInterface
        public boolean isStatusBarVisible() {
            return statusBarVisible;
        }

        @JavascriptInterface
        public boolean hasMeasuredInsets() {
            return insetsMeasured;
        }

        @JavascriptInterface
        public void setImmersiveFullscreen(boolean enabled) {
            runOnUiThread(() -> {
                View decor = getWindow().getDecorView();
                WindowInsetsControllerCompat controller = new WindowInsetsControllerCompat(getWindow(), decor);
                controller.setSystemBarsBehavior(
                    WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                );
                if (enabled) {
                    controller.hide(WindowInsetsCompat.Type.systemBars());
                } else {
                    getWindow().setStatusBarColor(Color.BLACK);
                    getWindow().setNavigationBarColor(Color.TRANSPARENT);
                    controller.setAppearanceLightStatusBars(false);
                    controller.setAppearanceLightNavigationBars(false);
                    controller.show(WindowInsetsCompat.Type.systemBars());
                }
                ViewCompat.requestApplyInsets(decor);
            });
        }
    }

    private static class OmniverseGoogleAuthBridge {
        private final Activity activity;
        private final WebView webView;

        OmniverseGoogleAuthBridge(Activity activity, WebView webView) {
            this.activity = activity;
            this.webView = webView;
        }

        private void emitResult(String idToken, String errorMessage) {
            final String tokenJson = JSONObject.quote(idToken != null ? idToken : "");
            final String errJson = JSONObject.quote(errorMessage != null ? errorMessage : "");
            final String js =
                "window.__omniverseOnNativeGoogleToken && window.__omniverseOnNativeGoogleToken(" +
                tokenJson + ", " + errJson + ");";
            webView.post(() -> webView.evaluateJavascript(js, null));
        }

        @JavascriptInterface
        public boolean isAvailable() {
            return true;
        }

        @JavascriptInterface
        public void openExternalUrl(String rawUrl) {
            if (rawUrl == null || rawUrl.trim().isEmpty()) return;
            Uri uri = Uri.parse(rawUrl.trim());
            if (uri.getScheme() == null || !"https".equalsIgnoreCase(uri.getScheme())) return;
            activity.runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    activity.startActivity(intent);
                } catch (Exception ignored) {}
            });
        }

        private void handleCredentialResponse(GetCredentialResponse response) {
            Credential credential = response.getCredential();
            if (credential instanceof CustomCredential &&
                GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(credential.getType())) {
                try {
                    GoogleIdTokenCredential tokenCred = GoogleIdTokenCredential.createFrom(credential.getData());
                    emitResult(tokenCred.getIdToken(), "");
                } catch (RuntimeException parseErr) {
                    emitResult("", "Invalid Google ID token: " + parseErr.getMessage());
                }
            } else {
                emitResult("", "Unexpected credential type returned.");
            }
        }

        private void tryGoogleIdFallback(CredentialManager credentialManager, String webClientId) {
            GetGoogleIdOption googleIdOption = new GetGoogleIdOption.Builder()
                .setFilterByAuthorizedAccounts(false)
                .setServerClientId(webClientId)
                .setAutoSelectEnabled(false)
                .build();
            GetCredentialRequest fallbackRequest = new GetCredentialRequest.Builder()
                .addCredentialOption(googleIdOption)
                .build();
            credentialManager.getCredentialAsync(
                activity,
                fallbackRequest,
                new CancellationSignal(),
                ContextCompat.getMainExecutor(activity),
                new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                    @Override
                    public void onResult(GetCredentialResponse response) {
                        handleCredentialResponse(response);
                    }

                    @Override
                    public void onError(@NonNull GetCredentialException e) {
                        String msg = e.getMessage() != null ? e.getMessage() : "No credentials available";
                        if (msg.toLowerCase(Locale.ROOT).contains("no credential")) {
                            msg = "No credentials available. Ensure the Android OAuth Client SHA-1 matches this APK and a Google account is signed in on this phone, or use Browser Sign-In below.";
                        }
                        emitResult("", msg);
                    }
                }
            );
        }

        @JavascriptInterface
        public void signIn(String rawWebClientId) {
            // Strictly take a single trimmed Web OAuth Client ID (never comma-separated)
            final String cleanId = rawWebClientId != null ? rawWebClientId.split(",")[0].trim() : "";
            if (cleanId.isEmpty() || !cleanId.endsWith(".apps.googleusercontent.com")) {
                emitResult("", "Invalid GOOGLE_CLIENT_ID: put a single Web OAuth Client ID (*.apps.googleusercontent.com) first in Script Properties.");
                return;
            }
            activity.runOnUiThread(() -> {
                try {
                    CredentialManager credentialManager = CredentialManager.create(activity);
                    // Primary: explicit Sign in with Google account picker (no One-Tap cooldown, shows all accounts)
                    GetSignInWithGoogleOption signInOption = new GetSignInWithGoogleOption.Builder(cleanId)
                        .build();
                    GetCredentialRequest request = new GetCredentialRequest.Builder()
                        .addCredentialOption(signInOption)
                        .build();

                    credentialManager.getCredentialAsync(
                        activity,
                        request,
                        new CancellationSignal(),
                        ContextCompat.getMainExecutor(activity),
                        new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                            @Override
                            public void onResult(GetCredentialResponse response) {
                                handleCredentialResponse(response);
                            }

                            @Override
                            public void onError(@NonNull GetCredentialException e) {
                                String msg = e.getMessage() != null ? e.getMessage() : "";
                                String lower = msg.toLowerCase(Locale.ROOT);
                                if (lower.contains("cancel")) {
                                    emitResult("", "Google Sign-In canceled.");
                                    return;
                                }
                                // Fallback: GetGoogleIdOption with setFilterByAuthorizedAccounts(false)
                                tryGoogleIdFallback(credentialManager, cleanId);
                            }
                        }
                    );
                } catch (Exception ex) {
                    emitResult("", ex.getMessage() != null ? ex.getMessage() : "Google Sign-In failed to launch.");
                }
            });
        }
    }

    private static boolean isAppHost(Uri uri) {
        if (uri == null) return false;
        String host = uri.getHost();
        if (host == null) return false;
        String lowerHost = host.toLowerCase(Locale.ROOT);
        return (
            LIVE_APP_HOST.equals(lowerHost) ||
            "localhost".equals(lowerHost) ||
            "127.0.0.1".equals(lowerHost)
        );
    }

    private static boolean isWebScheme(Uri uri) {
        if (uri == null || uri.getScheme() == null) return false;
        String scheme = uri.getScheme().toLowerCase(Locale.ROOT);
        return (
            "https".equals(scheme) ||
            "http".equals(scheme) ||
            "blob".equals(scheme) ||
            "data".equals(scheme)
        );
    }

    private class OmniverseWebViewClient extends BridgeWebViewClient {

        private final Activity activity;

        OmniverseWebViewClient(Bridge bridge, Activity activity) {
            super(bridge);
            this.activity = activity;
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            super.onPageFinished(view, url);
            ViewCompat.requestApplyInsets(view);
            pushInsetsToWebView(view);
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (request == null || request.getUrl() == null) {
                return false;
            }
            Uri url = request.getUrl();

            // Keep all embed/player iframes and sub-frame redirects inside the WebView
            if (!request.isForMainFrame()) {
                return !isWebScheme(url);
            }

            String scheme = url.getScheme() != null ? url.getScheme().toLowerCase(Locale.ROOT) : "";
            if ("blob".equals(scheme) || "data".equals(scheme) || isAppHost(url)) {
                return false;
            }

            // Only open external browser when the user explicitly taps an external link (e.g. "Open in Browser")
            if (("https".equals(scheme) || "http".equals(scheme)) && request.hasGesture()) {
                try {
                    Intent openIntent = new Intent(Intent.ACTION_VIEW, url);
                    activity.startActivity(openIntent);
                } catch (Exception ignored) {}
                return true;
            }

            // Block non-gestured main-frame hijacks / intent redirects from embed scripts
            return true;
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request != null && request.isForMainFrame() && request.getUrl() != null) {
                Uri uri = request.getUrl();
                String host = uri.getHost() != null ? uri.getHost().toLowerCase(Locale.ROOT) : "";
                if (LIVE_APP_HOST.equals(host) && !((MainActivity) activity).offlineAssetFallbackLoaded) {
                    ((MainActivity) activity).offlineAssetFallbackLoaded = true;
                    view.getSettings().setCacheMode(WebSettings.LOAD_CACHE_ONLY);
                    view.loadUrl("file:///android_asset/public/index.html");
                    return;
                }
            }
            super.onReceivedError(view, request, error);
        }

        @Deprecated
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, String rawUrl) {
            if (rawUrl == null || rawUrl.isEmpty()) {
                return false;
            }
            Uri url = Uri.parse(rawUrl);
            if (isAppHost(url)) {
                return false;
            }
            return super.shouldOverrideUrlLoading(view, rawUrl);
        }
    }

    private static class FullscreenBridgeWebChromeClient extends BridgeWebChromeClient {

        private final Activity activity;
        private View customView;
        private CustomViewCallback customViewCallback;
        private int originalSystemUiVisibility;

        FullscreenBridgeWebChromeClient(Bridge bridge, Activity activity) {
            super(bridge);
            this.activity = activity;
        }

        @Override
        public void onShowCustomView(View view, CustomViewCallback callback) {
            if (this.customView != null) {
                onHideCustomView();
                return;
            }
            this.customView = view;
            this.customViewCallback = callback;

            FrameLayout decorView = (FrameLayout) activity.getWindow().getDecorView();
            this.originalSystemUiVisibility = decorView.getSystemUiVisibility();

            view.setBackgroundColor(Color.BLACK);
            decorView.addView(
                view,
                new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                )
            );
            WindowInsetsControllerCompat controller = new WindowInsetsControllerCompat(activity.getWindow(), decorView);
            controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            controller.hide(WindowInsetsCompat.Type.systemBars());
        }

        @Override
        public void onHideCustomView() {
            if (this.customView == null) {
                return;
            }
            FrameLayout decorView = (FrameLayout) activity.getWindow().getDecorView();
            decorView.removeView(this.customView);
            decorView.setSystemUiVisibility(this.originalSystemUiVisibility);
            WindowInsetsControllerCompat controller = new WindowInsetsControllerCompat(activity.getWindow(), decorView);
            activity.getWindow().setStatusBarColor(Color.BLACK);
            activity.getWindow().setNavigationBarColor(Color.TRANSPARENT);
            controller.setAppearanceLightStatusBars(false);
            controller.setAppearanceLightNavigationBars(false);
            controller.show(WindowInsetsCompat.Type.systemBars());
            if (this.customViewCallback != null) {
                this.customViewCallback.onCustomViewHidden();
            }
            this.customView = null;
            this.customViewCallback = null;
            ViewCompat.requestApplyInsets(decorView);
        }
    }
}
