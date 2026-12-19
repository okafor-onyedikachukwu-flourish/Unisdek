// app.json holds the settings. For the web version hosted under a path (GitHub Pages serves it
// at /unidesc/), the build sets WEB_BASE_URL=/unidesc and every link and file gets that prefix.
module.exports = ({ config }) => {
  const base = process.env.WEB_BASE_URL;
  return base ? { ...config, experiments: { ...(config.experiments ?? {}), baseUrl: base } } : config;
};
