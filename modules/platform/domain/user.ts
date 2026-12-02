import { err, ok, type Result } from '@app/kernel/result';

export type UserStatus = 'active' | 'disabled';

export interface UserProps {
  id: string;
  entityId: string;
  displayName: string;
  email: string | null;
  status: UserStatus;
}

// The email is contact data only: identity comes from ExternalIdentity, never from the email.
export class User {
  readonly id: string;
  readonly entityId: string;
  readonly displayName: string;
  readonly email: string | null;
  readonly status: UserStatus;

  private constructor(props: UserProps) {
    this.id = props.id;
    this.entityId = props.entityId;
    this.displayName = props.displayName;
    this.email = props.email;
    this.status = props.status;
  }

  static create(
    input: Omit<UserProps, 'status' | 'email'> & { email?: string },
  ): Result<User, 'empty_display_name'> {
    const displayName = input.displayName.trim();
    if (displayName === '') return err('empty_display_name');
    return ok(new User({ ...input, displayName, email: input.email ?? null, status: 'active' }));
  }

  static restore(props: UserProps): User {
    return new User(props);
  }

  disable(): User {
    const { id, entityId, displayName, email } = this;
    return new User({ id, entityId, displayName, email, status: 'disabled' });
  }
}
