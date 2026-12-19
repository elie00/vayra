# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile
# Pont JS ExoPlayer : la WebView appelle window.HarborExo par réflexion
-keepclassmembers class app.vayra.HarborExoBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class app.vayra.HarborExoBridge { *; }

# Plugins Tauri Android : classes instanciées par réflexion depuis Rust et
# configs/args désérialisés par Jackson (noms de champs requis). R8 les
# strippait → le plugin deep-link voyait une config mobile vide et ignorait
# les liens harbor:// en release.
-keep class app.tauri.** { *; }
-keepclassmembers class app.tauri.** { *; }
-keep @app.tauri.annotation.TauriPlugin class * { *; }
-keep @app.tauri.annotation.InvokeArg class * { *; }

# Stockage credentials Android Keystore : objet Kotlin appelé uniquement par
# réflexion JNI depuis Rust (settings_store.rs) — sans -keep, R8 le strippe.
-keep class app.vayra.HarborCredentials { *; }

# Barres système et retours haptiques natifs pour la page :
# la WebView appelle window.VayraInsets.read() et window.VayraHaptics.perform(kind)
-keepclassmembers class app.vayra.MainActivity$Insets {
    @android.webkit.JavascriptInterface <methods>;
}
-keepclassmembers class app.vayra.MainActivity$Haptics {
    @android.webkit.JavascriptInterface <methods>;
}

# Navigateur d'addons intégré : la WebView principale appelle window.VayraAddonBrowser
# et la WebView du navigateur d'addons appelle VayraAddonCapture par réflexion.
-keepclassmembers class app.vayra.VayraAddonBrowser {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class app.vayra.VayraAddonBrowser { *; }
-keepclassmembers class app.vayra.VayraAddonBrowser$CaptureBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class app.vayra.VayraAddonBrowser$CaptureBridge { *; }

# Service foreground de lecture média et transferts : instancié par le système Android.
-keep class app.vayra.VayraPlaybackService { *; }
-keepclassmembers class app.vayra.VayraPlaybackService { *; }

# Vérificateur TLS Android (rustls-platform-verifier utilisé par librqbit/reqwest 0.13) :
# appelé uniquement par réflexion JNI depuis Rust.
-keep,includedescriptorclasses class org.rustls.platformverifier.** { *; }
