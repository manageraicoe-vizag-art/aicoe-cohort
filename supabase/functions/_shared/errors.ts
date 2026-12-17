/** A mistake the user can fix: the server shows its message to them as is. */
export class UserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserError";
  }
}
