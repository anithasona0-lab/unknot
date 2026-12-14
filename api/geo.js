// Returns only the visitor's 2-letter country code, read from Vercel's edge header.
// No IP address is read, logged or stored. Used to fill profiles.country for aggregate analytics.
module.exports = (req, res) => {
  const c = String(req.headers['x-vercel-ip-country'] || '').toUpperCase();
  res.setHeader('Cache-Control', 'private, no-store');
  res.status(200).json({ country: /^[A-Z]{2}$/.test(c) ? c : null });
};
