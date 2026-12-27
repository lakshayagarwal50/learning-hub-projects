// The API's description of itself, for programs. The fields and limits come from the schemas that check the input.
import { z } from 'zod';
import { emailOnly, googleConnect, login, newAccount, passwordChange, reset, user } from './accounts/schemas.ts';
import { openingHours, week } from './hours/schemas.ts';
import { blockedCustomer, idempotencyKey, newOrder, order, orderFilter, orderPage, statusChange } from './orders/schemas.ts';
import { colleague, newColleague, roleChange } from './staff/schemas.ts';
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
const BAD_BODY = { 400: 'invalid_dish, invalid_json', 409: 'name_taken', 413: 'body_too_large', 415: 'unsupported_media_type' };
const LIMIT = { 429: 'too_many_attempts' };
const LOGIN = { 401: 'not_logged_in' };
const ROLE = { ...LOGIN, 403: 'not_allowed, foreign_site' }; // logged in, and with the right role
const needsLogin = { security: [{ session: [] }] };
const setsCookie = { headers: header('Set-Cookie', 'The session') };
// All of these take a JSON body, and can go wrong in the same ways.
const withBody = (name: string, texts: Record<number, string> = {}, success: object = {}) => ({
  requestBody: { required: true, content: json(ref(name)) },
  responses: { ...success, ...problems({ 400: 'invalid_input, invalid_json', 403: 'foreign_site', 413: BAD_BODY[413], 415: BAD_BODY[415], ...OUR_SIDE, ...texts }) },
});
const post = (operationId: string, summary: string, { responses, ...more }: ReturnType<typeof withBody>, success: object, extra: object = {}) =>
  ({ post: { summary, operationId, ...extra, ...more, responses: { ...success, ...responses } } });
const id = { name: 'id', in: 'path', required: true, schema: { type: 'string' } };
const binary = (type: string) => ({ [type]: { schema: { type: 'string', contentMediaType: type } } });
const query = (filter: z.ZodType) => Object.entries(describe(filter).properties ?? {}).map(([name, schema]) => ({ name, in: 'query', schema }));
const keyHeader = { name: 'Idempotency-Key', in: 'header', required: true, description: 'A new random text for each order. The same one again means: the same order', schema: describe(idempotencyKey) };

export const apiDescription = {
  openapi: '3.1.1',
  info: { title: "Meera's café", version: '7.0.0', description: 'The menu, photos, accounts, who works here, and orders. Every error has a code. Any change can be refused with 403 foreign_site, if another website is behind it.' },
  paths: {
    '/dishes': {
      get: {
        summary: 'The menu, by category and name', operationId: 'listDishes', parameters: query(dishFilter),
        responses: { 200: answer('The dishes that fit all filters', list('Dish')), ...problems({ 400: 'invalid_filter', ...OUR_SIDE }) },
      },
      post: {
        summary: 'Add a dish (managers)', operationId: 'createDish', ...needsLogin, requestBody: { required: true, content: json(ref('NewDish')) },
        responses: {
          201: { ...answer('The new dish', ref('Dish')), headers: header('Location', 'Its address') },
          ...problems({ ...BAD_BODY, ...ROLE, ...OUR_SIDE }),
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
        summary: 'Change some fields of a dish (managers. Staff: only soldOut)', operationId: 'updateDish', ...needsLogin, requestBody: { required: true, content: json(ref('DishChange')) },
        responses: {
          200: answer('The whole dish, as it is now', ref('Dish')),
          ...problems({ ...BAD_BODY, 400: 'invalid_dish, invalid_json, invalid_url', 404: 'not_found', ...ROLE, ...OUR_SIDE }),
        },
      },
      delete: {
        summary: 'Take a dish away (managers)', operationId: 'deleteDish', ...needsLogin,
        responses: { 204: { description: 'Gone' }, ...problems({ 400: 'invalid_url', 404: 'not_found', ...ROLE, ...OUR_SIDE }) },
      },
    },
    '/dishes/{id}/photo': {
      parameters: [id],
      put: {
        summary: 'Give a dish a photo, or a new one (managers)', operationId: 'putPhoto', ...needsLogin,
        requestBody: { required: true, content: { 'multipart/form-data': { schema: { type: 'object', required: ['photo'], properties: { photo: { type: 'string', contentMediaType: 'application/octet-stream', description: 'JPEG, PNG or WebP, up to 10 MB' } } } } } },
        responses: {
          200: answer('The whole dish, with the address of its photo', ref('Dish')),
          ...problems({ ...ROLE, 400: 'invalid_photo, invalid_url', 404: 'not_found', 413: BAD_BODY[413], 415: BAD_BODY[415], ...OUR_SIDE }),
        },
      },
      delete: {
        summary: 'Take the photo away (managers)', operationId: 'deletePhoto', ...needsLogin,
        responses: { 204: { description: 'Gone' }, ...problems({ 400: 'invalid_url', 404: 'not_found', ...ROLE, ...OUR_SIDE }) },
      },
    },
    '/photos/{name}': {
      parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string' } }],
      get: {
        summary: 'A photo. Its address is in the dish', operationId: 'getPhoto',
        responses: { 200: { description: 'At most 800 pixels wide and high', content: binary('image/webp') }, ...problems({ 400: 'invalid_url', 404: 'not_found', 500: OUR_SIDE[500] }) },
      },
    },
    '/categories': {
      get: {
        summary: 'All categories, in the order of the menu', operationId: 'listCategories',
        responses: { 200: answer('The categories', list('Category')), ...problems(OUR_SIDE) },
      },
    },
    '/signup': post('signUp', 'Ask for an account: a link comes by mail', withBody('EmailOnly', LIMIT), { 202: { description: 'Always the same, whether there is an account or not' } }),
    '/signup/finish': post('finishSignup', 'Choose a name and a password, with the token from the mail', withBody('NewAccount', { ...LIMIT, 400: 'invalid_input, invalid_json, invalid_link' }), { 201: answer('The new user, not logged in yet', ref('User')) }),
    '/login': post('logIn', 'Log in on this device', withBody('Login', { ...LIMIT, 401: 'wrong_login' }), { 200: { ...answer('The user', ref('User')), ...setsCookie } }),
    '/login/google': {
      get: {
        summary: 'Sign in with Google. The browser itself goes here, and no script', operationId: 'signInWithGoogle',
        responses: { 303: { description: 'On to Google. Or to /login?problem=google_unavailable', headers: header('Location', 'Where to go') }, ...problems({ ...LIMIT, ...OUR_SIDE }) },
      },
    },
    '/login/google/callback': {
      get: {
        summary: 'Google sends the visitor back to this address', operationId: 'backFromGoogle',
        parameters: ['state', 'code', 'error'].map((name) => ({ name, in: 'query', schema: { type: 'string' } })),
        responses: { 303: { description: 'To / (logged in), /connect-google (there is an account with this address already), or /login?problem= with failed, cancelled, unverified_email or google_unavailable', headers: { ...header('Location', 'Where to go'), ...header('Set-Cookie', 'The session, or the way there') } }, ...problems(OUR_SIDE) },
      },
    },
    '/login/google/connect': post('connectGoogle', 'Connect an account with Google, by its password. Once is enough', withBody('GoogleConnect', { ...LIMIT, 400: 'invalid_input, invalid_json, invalid_link', 403: 'wrong_password, foreign_site' }),
      { 200: { ...answer('The user', ref('User')), ...setsCookie } }),
    '/logout': {
      post: {
        summary: 'Log out on this device', operationId: 'logOut',
        responses: { 204: { description: 'Logged out, or never was logged in', ...setsCookie }, ...problems({ 403: 'foreign_site', ...OUR_SIDE }) },
      },
    },
    '/me': {
      get: {
        summary: 'Who is logged in?', operationId: 'whoAmI', ...needsLogin,
        responses: { 200: answer('The user', ref('User')), ...problems({ ...LOGIN, ...OUR_SIDE }) },
      },
    },
    '/me/password': post('changePassword', 'Change the password, and log out all other devices', withBody('PasswordChange', { ...LIMIT, ...LOGIN, 403: 'wrong_password, foreign_site' }), { 204: { description: 'Changed', ...setsCookie } }, needsLogin),
    '/me/sessions': {
      delete: {
        summary: 'Log out everywhere', operationId: 'logOutEverywhere', ...needsLogin,
        responses: { 204: { description: 'Logged out', ...setsCookie }, ...problems({ ...LOGIN, 403: 'foreign_site', ...OUR_SIDE }) },
      },
    },
    '/password-reset': post('requestReset', 'Password forgotten: a link comes by mail', withBody('EmailOnly', LIMIT), { 202: { description: 'Always the same, whether there is an account or not' } }),
    '/password-reset/finish': post('finishReset', 'Choose a new password, with the token from the mail', withBody('Reset', { ...LIMIT, 400: 'invalid_input, invalid_json, invalid_link' }), { 204: { description: 'Changed, and logged out everywhere' } }),
    '/staff': {
      get: {
        summary: 'Who works here (managers)', operationId: 'listStaff', ...needsLogin,
        responses: { 200: answer('Managers first, then by name', list('Colleague')), ...problems({ ...LOGIN, 403: 'not_allowed', ...OUR_SIDE }) },
      },
      ...post('addColleague', 'Give a role to somebody who has an account (managers)', withBody('NewColleague', { ...ROLE, 404: 'no_account', 409: 'works_here' }),
        { 201: { ...answer('The new colleague', ref('Colleague')), headers: header('Location', 'Their address') } }, needsLogin),
    },
    '/staff/{id}': {
      parameters: [id],
      patch: {
        summary: 'Change the role (managers)', operationId: 'changeRole', ...needsLogin,
        requestBody: { required: true, content: json(ref('RoleChange')) },
        responses: {
          200: answer('The colleague', ref('Colleague')),
          ...problems({ ...ROLE, 400: 'invalid_input, invalid_json, invalid_url', 403: 'not_allowed, own_role, foreign_site', 404: 'not_found', 413: BAD_BODY[413], 415: BAD_BODY[415], ...OUR_SIDE }),
        },
      },
      delete: {
        summary: 'They stop working here, and are a customer again (managers)', operationId: 'removeColleague', ...needsLogin,
        responses: { 204: { description: 'Gone' }, ...problems({ ...ROLE, 400: 'invalid_url', 403: 'not_allowed, own_role, foreign_site', 404: 'not_found', ...OUR_SIDE }) },
      },
    },
    '/orders': {
      get: {
        summary: 'Orders, the newest first. Customers see their own, staff see all', operationId: 'listOrders', ...needsLogin, parameters: query(orderFilter),
        responses: { 200: answer('One page', ref('OrderPage')), ...problems({ ...LOGIN, 400: 'invalid_filter', ...OUR_SIDE }) },
      },
      ...post('placeOrder', 'Order ahead', withBody('NewOrder', {
        ...LOGIN, 400: 'invalid_order, invalid_key, invalid_json', 403: 'ordering_blocked, foreign_site', 409: 'open_order, dish_unavailable, price_changed, kitchen_closed', 422: 'key_reused',
      }), { 201: { ...answer('The order. The same one again for a retry', ref('Order')), headers: header('Location', 'Its address') } }, { ...needsLogin, parameters: [keyHeader] }),
    },
    '/orders/{id}': {
      parameters: [id],
      get: {
        summary: 'One order', operationId: 'getOrder', ...needsLogin,
        responses: { 200: answer('The order', ref('Order')), ...problems({ ...LOGIN, 400: 'invalid_url', 404: 'not_found', ...OUR_SIDE }) },
      },
      patch: {
        summary: 'The next status. Customers: only cancelled, as long as it is placed', operationId: 'changeOrder', ...needsLogin,
        ...withBody('StatusChange', { ...ROLE, 400: 'invalid_order, invalid_json, invalid_url', 404: 'not_found', 409: 'wrong_status, too_early' }, { 200: answer('The order', ref('Order')) }),
      },
    },
    '/opening-hours': {
      get: { summary: 'When orders are taken', operationId: 'getOpeningHours', responses: { 200: answer('The week, and whether it is open now', ref('OpeningHours')), ...problems(OUR_SIDE) } },
      put: {
        summary: 'Set the whole week (managers)', operationId: 'setOpeningHours', ...needsLogin,
        ...withBody('Week', ROLE, { 200: answer('The week, and whether it is open now', ref('OpeningHours')) }),
      },
    },
    '/blocked-customers': {
      get: {
        summary: 'Who cannot order ahead any more (managers)', operationId: 'listBlockedCustomers', ...needsLogin,
        responses: { 200: answer('By name', list('BlockedCustomer')), ...problems({ ...LOGIN, 403: 'not_allowed', ...OUR_SIDE }) },
      },
    },
    '/blocked-customers/{id}': {
      parameters: [id],
      delete: {
        summary: 'Let them order again (managers)', operationId: 'unblockCustomer', ...needsLogin,
        responses: { 204: { description: 'Done' }, ...problems({ ...ROLE, 400: 'invalid_url', 404: 'not_found', ...OUR_SIDE }) },
      },
    },
    '/health': {
      get: {
        summary: 'Is the server alive?', operationId: 'health',
        responses: { 200: answer('It is', describe(z.object({ status: z.literal('ok') }))) },
      },
    },
    '/health/ready': {
      get: {
        summary: 'Can it work? Only with a database', operationId: 'ready',
        responses: { 200: answer('It can', describe(z.object({ status: z.literal('ok') }))), ...problems({ 503: 'database_unavailable' }) },
      },
    },
    '/openapi.json': {
      get: { summary: 'This description', operationId: 'describeApi', responses: { 200: answer('An OpenAPI document', { type: 'object' }) } },
    },
  },
  components: {
    schemas: {
      Dish: describe(dish), NewDish: describe(newDish), DishChange: { ...describe(dishChange), minProperties: 1 },
      User: describe(user), EmailOnly: describe(emailOnly), GoogleConnect: describe(googleConnect), NewAccount: describe(newAccount), Reset: describe(reset), Login: describe(login), PasswordChange: describe(passwordChange),
      Colleague: describe(colleague), NewColleague: describe(newColleague), RoleChange: describe(roleChange),
      Order: describe(order), OrderPage: describe(orderPage), NewOrder: describe(newOrder), StatusChange: describe(statusChange),
      Week: describe(week), OpeningHours: describe(openingHours), BlockedCustomer: describe(blockedCustomer),
      Category: describe(category), Error: describe(error),
    },
    securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: '__Host-session', description: 'On localhost, without https, it is only called session' } },
  },
};
