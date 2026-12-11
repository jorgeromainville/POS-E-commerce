import Joi from 'joi';

export type NodeEnv = 'development' | 'production' | 'test';

export interface EnvVars {
  NODE_ENV: NodeEnv;
  PORT: number;
  DATABASE_URL: string;
  DIRECT_URL: string;
  JWT_SECRET: string;
  JWT_EXPIRES_IN: number;
  JWT_REFRESH_SECRET: string;
  JWT_REFRESH_EXPIRES_IN: number;
  CORS_ORIGIN: string;
  MOCKPAY_API_URL: string;
  MOCKPAY_SECRET_KEY: string;
  MOCKPAY_PUBLIC_KEY: string;
}

export const envValidationSchema = Joi.object<EnvVars, true>({
  NODE_ENV: Joi.string()
    .valid('development', 'production', 'test')
    .default('development'),
  PORT: Joi.number().port().default(3000),
  DATABASE_URL: Joi.string()
    .uri({ scheme: ['postgres', 'postgresql'] })
    .required(),
  DIRECT_URL: Joi.string()
    .uri({ scheme: ['postgres', 'postgresql'] })
    .required(),
  JWT_SECRET: Joi.string().min(32).required(),
  JWT_EXPIRES_IN: Joi.number().integer().positive().default(900),
  JWT_REFRESH_SECRET: Joi.string().min(32).required(),
  JWT_REFRESH_EXPIRES_IN: Joi.number().integer().positive().default(604800),
  CORS_ORIGIN: Joi.string().default('http://localhost:5173'),
  MOCKPAY_API_URL: Joi.string()
    .uri()
    .default('https://api-mock-payment.funvaltech.cloud'),
  MOCKPAY_SECRET_KEY: Joi.string().allow('').default(''),
  MOCKPAY_PUBLIC_KEY: Joi.string().allow('').default(''),
});

export const envValidationOptions: Joi.ValidationOptions = {
  abortEarly: false,
  allowUnknown: true,
  convert: true,
};
