module.exports = function (api) {
  // Cache keyed on NODE_ENV so the production-only console stripping below
  // is applied correctly (release) and skipped in development.
  api.cache.invalidate(() => process.env.NODE_ENV);

  const isProduction =
    process.env.NODE_ENV === "production" || process.env.BABEL_ENV === "production";

  const plugins = [];

  // Strip console.log (and debug/info) from release builds to avoid leaking
  // user data (phone numbers, emails, GPS) into device logs. Keep error/warn.
  if (isProduction) {
    plugins.push(["transform-remove-console", { exclude: ["error", "warn"] }]);
  }

  // react-native-reanimated/plugin must always remain the LAST plugin.
  plugins.push("react-native-reanimated/plugin");

  return {
    presets: [
      ["babel-preset-expo", { jsxImportSource: "nativewind" }],
      "nativewind/babel",
    ],
    plugins,
  };
};