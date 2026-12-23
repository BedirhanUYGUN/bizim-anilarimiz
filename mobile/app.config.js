const fs = require("fs");
const path = require("path");

// Sabit ayarlar app.json'dadır; burada yalnız ortama göre değişenler eklenir.
module.exports = ({ config }) => {
  const mapsKey = process.env.GOOGLE_MAPS_ANDROID_API_KEY?.trim();
  const easProjectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID?.trim();
  const hasGoogleServices = fs.existsSync(path.join(__dirname, "google-services.json"));

  return {
    ...config,
    android: {
      ...config.android,
      ...(mapsKey ? { config: { ...config.android?.config, googleMaps: { apiKey: mapsKey } } } : {}),
      ...(hasGoogleServices ? { googleServicesFile: "./google-services.json" } : {}),
    },
    extra: {
      ...config.extra,
      // `extra` uygulamanın içine yazılır: anahtarın kendisi değil, yalnız varlığı girer.
      googleMapsConfigured: Boolean(mapsKey),
      ...(easProjectId ? { eas: { ...config.extra?.eas, projectId: easProjectId } } : {}),
    },
  };
};
