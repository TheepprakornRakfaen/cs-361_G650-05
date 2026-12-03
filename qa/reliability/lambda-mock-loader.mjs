// ESM loader hook สำหรับทดสอบ Lambda functions จริงภายใต้สถานการณ์ error/failure
// จำลอง pg, @aws-sdk/client-s3, @aws-sdk/s3-request-presigner, @aws-sdk/client-cognito-identity-provider
const MOCK_MODULES = new Set([
  "pg",
  "@aws-sdk/client-s3",
  "@aws-sdk/s3-request-presigner",
  "@aws-sdk/client-cognito-identity-provider",
]);

const MOCK_PREFIX = `${import.meta.url}?mock=`;

export async function resolve(specifier, context, next) {
  if (MOCK_MODULES.has(specifier)) {
    return { url: `${MOCK_PREFIX}${encodeURIComponent(specifier)}`, shortCircuit: true };
  }
  return next(specifier, context);
}

export async function load(url, context, next) {
  const mocked = url.startsWith(MOCK_PREFIX)
    ? decodeURIComponent(url.slice(MOCK_PREFIX.length))
    : null;

  if (mocked === "pg") {
    return {
      format: "module",
      shortCircuit: true,
      source: `
        export class Pool {
          constructor(config) {
            this.config = config;
            this.handlers = {};
            globalThis.__lambdaMocks?.pools?.push(this);
          }
          on(event, fn) {
            this.handlers[event] = fn;
            return this;
          }
          emitError(err) {
            this.handlers.error?.(err);
          }
          async query(sql, params) {
            return globalThis.__lambdaMocks.onQuery(sql, params, false);
          }
          async connect() {
            return globalThis.__lambdaMocks.onConnect();
          }
        }
        export default { Pool };
      `,
    };
  }

  if (mocked === "@aws-sdk/client-s3") {
    return {
      format: "module",
      shortCircuit: true,
      source: `
        export class S3Client {
          async send(cmd) {
            return globalThis.__lambdaMocks.onS3Send(cmd);
          }
        }
        export class HeadObjectCommand {
          constructor(input) { this.name = "HeadObjectCommand"; this.input = input; }
        }
        export class GetObjectCommand {
          constructor(input) { this.name = "GetObjectCommand"; this.input = input; }
        }
        export class PutObjectCommand {
          constructor(input) { this.name = "PutObjectCommand"; this.input = input; }
        }
      `,
    };
  }

  if (mocked === "@aws-sdk/s3-request-presigner") {
    return {
      format: "module",
      shortCircuit: true,
      source: `
        export async function getSignedUrl(_client, cmd, opts) {
          return globalThis.__lambdaMocks.onGetSignedUrl(cmd, opts);
        }
      `,
    };
  }

  if (mocked === "@aws-sdk/client-cognito-identity-provider") {
    return {
      format: "module",
      shortCircuit: true,
      source: `
        const mkCmd = (name) => class {
          constructor(input) { this.commandName = name; this.input = input; }
        };
        export class CognitoIdentityProviderClient {
          async send(cmd) {
            return globalThis.__lambdaMocks.onCognitoSend(cmd);
          }
        }
        export const AdminCreateUserCommand = mkCmd("AdminCreateUserCommand");
        export const AdminDeleteUserCommand = mkCmd("AdminDeleteUserCommand");
        export const AdminDisableUserCommand = mkCmd("AdminDisableUserCommand");
        export const AdminEnableUserCommand = mkCmd("AdminEnableUserCommand");
        export const AdminAddUserToGroupCommand = mkCmd("AdminAddUserToGroupCommand");
        export const AdminListGroupsForUserCommand = mkCmd("AdminListGroupsForUserCommand");
        export const AdminRemoveUserFromGroupCommand = mkCmd("AdminRemoveUserFromGroupCommand");
        export const AdminUpdateUserAttributesCommand = mkCmd("AdminUpdateUserAttributesCommand");
        export const ListUsersCommand = mkCmd("ListUsersCommand");
        export const ListUsersInGroupCommand = mkCmd("ListUsersInGroupCommand");
      `,
    };
  }

  return next(url, context);
}
