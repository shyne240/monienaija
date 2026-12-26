'use strict';
const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const http = require('node:http');
const os = require('node:os');
const { permittedCustomerJourney } = require('./local-sms-config-policy.cjs');
const address = '192.168.0.125';
if (
  !Object.values(os.networkInterfaces())
    .flat()
    .some((item) => item?.address === address)
)
  throw new Error('Approved Wi-Fi address changed');
const state = path.join(process.env.LOCALAPPDATA, 'MonieNaija', 'sms-test');
https
  .createServer(
    {
      key: fs.readFileSync(path.join(state, 'phone-server.key')),
      cert: fs.readFileSync(path.join(state, 'phone-server.crt')),
      minVersion: 'TLSv1.2',
    },
    (req, res) => {
      const route = (req.url || '').split('?')[0];
      if (req.method === 'GET' && !route.startsWith('/api/')) {
        const root = 'C:/dev/monienaija-review-evidence/phone-test/full-registration-web-v2';
        let relative;
        try {
          relative = decodeURIComponent(route);
        } catch {
          res.writeHead(400);
          res.end();
          return;
        }
        const file = path.resolve(root, '.' + relative);
        if (!file.startsWith(path.resolve(root) + path.sep) && file !== path.resolve(root)) {
          res.writeHead(403);
          res.end();
          return;
        }
        const target =
          fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(root, 'index.html');
        if (!fs.existsSync(target)) {
          res.writeHead(404);
          res.end();
          return;
        }
        const types = {
          '.html': 'text/html',
          '.js': 'application/javascript',
          '.css': 'text/css',
          '.png': 'image/png',
          '.gif': 'image/gif',
          '.ttf': 'font/ttf',
        };
        res.writeHead(200, {
          'Content-Type': types[path.extname(target)] || 'application/octet-stream',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        fs.createReadStream(target).pipe(res);
        return;
      }
      const allowed =
        !/%|\\|\.\./.test(route) &&
        ((req.method === 'GET' &&
          /^\/api\/v1\/(health(?:\/ready)?|customers\/|agents\/)/.test(route)) ||
          permittedCustomerJourney(req.method, route) ||
          (req.method === 'POST' &&
            (/^\/api\/v1\/customers\/registration-sessions\/(start|status|otp|otp\/verify|test-complete|onboarding-state)$/.test(
              route,
            ) ||
              /^\/api\/v1\/customers\/sessions(?:\/logout)?$/.test(route))));
      if (!allowed) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end('{"message":"This action is currently unavailable."}');
        return;
      }
      const upstream = http.request(
        {
          host: '127.0.0.1',
          port: 3100,
          method: req.method,
          path: req.url,
          headers: { ...req.headers, host: '127.0.0.1:3100' },
        },
        (response) => {
          res.writeHead(response.statusCode, response.headers);
          response.pipe(res);
        },
      );
      upstream.on('error', () => {
        res.writeHead(503);
        res.end('Local test API unavailable');
      });
      req.pipe(upstream);
    },
  )
  .listen(8443, address, () => console.log('PHONE_OTP_HTTPS_READY'));
