# Cyph's own Kotlin: the web side calls CyphNative (a @JavascriptInterface) and Android starts the widgets, services and
# receivers by name, so the shrinker must not rename or drop any of it.
-keep class com.cyph.app.** { *; }
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes JavascriptInterface
