package com.lucifer.omniverse;

import android.app.Activity;
import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.FrameLayout;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            webView.setBackgroundColor(Color.parseColor("#0b0f17"));
            WebSettings settings = webView.getSettings();
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            webView.setWebChromeClient(new FullscreenBridgeWebChromeClient(this.bridge, this));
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
            decorView.setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_FULLSCREEN |
                View.SYSTEM_UI_FLAG_HIDE_NAVIGATION |
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY |
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE |
                View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN |
                View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            );
        }

        @Override
        public void onHideCustomView() {
            if (this.customView == null) {
                return;
            }
            FrameLayout decorView = (FrameLayout) activity.getWindow().getDecorView();
            decorView.removeView(this.customView);
            decorView.setSystemUiVisibility(this.originalSystemUiVisibility);
            if (this.customViewCallback != null) {
                this.customViewCallback.onCustomViewHidden();
            }
            this.customView = null;
            this.customViewCallback = null;
        }
    }
}
