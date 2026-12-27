// The API's description of itself, for programs. The fields and limits come from the schemas that check the input.
import { z } from 'zod';
import { category, dish, dishChange, dishFilter, newDish } from './menu/schemas.ts';

// io: 'input' describes what's sent, before trim and defaults. For the answers, it leaves room for new fields:
// adding one breaks no promise.
function describe(schema: z.ZodType) {
  const { $schema, ...rest } = z.toJSONSchema(schema, { io: 'input' });
  return rest;
}

const error = z.object({
  error: z.object({ code: z.string(), message: z.string(), fields: z.record(z.string(), z.string()).optional() }),
});

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: object) => ({ 'application/json': { schema } });
const answer = (description: string, schema: object) => ({ description, content: json(schema) });
const list = (name: string) => ({ type: 'array', items: ref(name) });
const problems = (texts: Record<number, string>) =>
  Object.fromEntries(Object.entries(texts).map(([status, description]) => [status, answer(description, ref('Error'))]));

const OUR_SIDE = { 500: 'internal_error', 503: 'database_unavailable' };
const header = (name: string, description: string) => ({ [name]: { description, schema: { type: 'string' } } });
const NO_KEY = { 401: 'unauthorized', 403: 'read_only' };
const BAD_BODY = { 400: 'invalid_dish, invalid_json', 409: 'name_taken', 413: 'body_too_large', 415: 'unsupported_media_type' };
const needsKey = { security: [{ menuKey: [] }] };
const id = { name: 'id', in: 'path', required: true, schema: { type: 'string' } };
const filters = Object.entries(describe(dishFilter).properties ?? {}).map(([name, schema]) => ({ name, in: 'query', schema }));

export const apiDescription = {
  openapi: '3.1.1',
  info: { title: "Meera's café", version: '2.0.0', description: 'The menu: read it, and change it with the key. Every error has a code.' },
  paths: {
    '/dishes': {
      get: {
        summary: 'The menu, by category and name', operationId: 'listDishes', parameters: filters,
        responses: { 200: answer('The dishes that fit all filters', list('Dish')), ...problems({ 400: 'invalid_filter', ...OUR_SIDE }) },
      },
      post: {
        summary: 'Add a dish', operationId: 'createDish', ...needsKey, requestBody: { required: true, content: json(ref('NewDish')) },
        responses: {
          201: { ...answer('The new dish', ref('Dish')), headers: header('Location', 'Its address') },
          ...problems({ ...BAD_BODY, ...NO_KEY, ...OUR_SIDE }),
        },
      },
    },
    '/dishes/{id}': {
      parameters: [id],
      get: {
        summary: 'One dish', operationId: 'getDish',
        responses: { 200: answer('The dish', ref('Dish')), ...problems({ 400: 'invalid_url', 404: 'not_found', ...OUR_SIDE }) },
      },
      patch: {
        summary: 'Change some fields of a dish', operationId: 'updateDish', ...needsKey, requestBody: { required: true, content: json(ref('DishChange')) },
        responses: {
          200: answer('The whole dish, as it is now', ref('Dish')),
          ...problems({ ...BAD_BODY, 400: 'invalid_dish, invalid_json, invalid_url', 404: 'not_found', ...NO_KEY, ...OUR_SIDE }),
        },
      },
      delete: {
        summary: 'Take a dish away', operationId: 'deleteDish', ...needsKey,
        responses: { 204: { description: 'Gone' }, ...problems({ 400: 'invalid_url', 404: 'not_found', ...NO_KEY, ...OUR_SIDE }) },
      },
    },
    '/categories': {
      get: {
        summary: 'All categories, in the order of the menu', operationId: 'listCategories',
        responses: { 200: answer('The categories', list('Category')), ...problems(OUR_SIDE) },
      },
    },
    '/health': {
      get: {
        summary: 'Is the server alive?', operationId: 'health',
        responses: { 200: answer('It is', describe(z.object({ status: z.literal('ok') }))) },
      },
    },
    '/openapi.json': {
      get: { summary: 'This description', operationId: 'describeApi', responses: { 200: answer('An OpenAPI document', { type: 'object' }) } },
    },
  },
  components: {
    schemas: {
      Dish: describe(dish), NewDish: describe(newDish), DishChange: { ...describe(dishChange), minProperties: 1 },
      Category: describe(category), Error: describe(error),
    },
    securitySchemes: { menuKey: { type: 'http', scheme: 'bearer' } },
  },
};
