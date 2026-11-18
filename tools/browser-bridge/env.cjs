/**
 * Which Dataverse environment the browser bridge talks to.
 *
 *   DEV  ts-htg-project-dev.crm3.dynamics.com  where all iteration happens: schema deploy, seed, verify
 *                                               (default here).
 *   PROD exhibitions.crm3.dynamics.com          managed; receives reviewed solution imports only. The
 *                                               bridge refuses PROD unless GP_ENV=prod AND
 *                                               GP_ALLOW_PRODUCTION=1 are both set (see server.cjs).
 *
 * GP_ENV may be "dev", "prod" or a full environment URL.
 */
'use strict';

const DEV = 'https://ts-htg-project-dev.crm3.dynamics.com';
const PROD = 'https://exhibitions.crm3.dynamics.com';

const ALIASES = { dev: DEV, prod: PROD };

const resolve = (v) => (ALIASES[String(v || '').toLowerCase()] || v || DEV).replace(/\/+$/, '');

const ENV = resolve(process.env.GP_ENV);

const isProd = (url = ENV) => new URL(url).hostname === new URL(PROD).hostname;

module.exports = { DEV, PROD, ENV, resolve, isProd };
