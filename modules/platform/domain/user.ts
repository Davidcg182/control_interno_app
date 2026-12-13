import { err, ok, type Result } from '@app/kernel/result';
import { EmailAddress } from './email-address.ts';
import { invitationExpiry } from './invitation.ts';

export type UserStatus = 'invited' | 'active' | 'disabled';

export interface UserProps {
  id: string;
  entityId: string;
  displayName: string;
  email: string | null;
  status: UserStatus;
  invitationExpiresAt: Date | null;
}

// The email is contact data and the invitation key: identity still comes from ExternalIdentity.
export class User {
  readonly id: string;
  readonly entityId: string;
  readonly displayName: string;
  readonly email: string | null;
  readonly status: UserStatus;
  readonly invitationExpiresAt: Date | null;

  private constructor(props: UserProps) {
    this.id = props.id;
    this.entityId = props.entityId;
    this.displayName = props.displayName;
    this.email = props.email;
    this.status = props.status;
    this.invitationExpiresAt = props.invitationExpiresAt;
  }

  static create(input: {
    id: string;
    entityId: string;
    displayName: string;
    email?: string;
  }): Result<User, 'empty_display_name' | 'invalid_email'> {
    const displayName = input.displayName.trim();
    if (displayName === '') return err('empty_display_name');
    const email = input.email === undefined ? null : EmailAddress.parse(input.email);
    if (email && !email.ok) return email;
    const { id, entityId } = input;
    return ok(
      new User({
        id,
        entityId,
        displayName,
        email: email?.value.value ?? null,
        status: 'active',
        invitationExpiresAt: null,
      }),
    );
  }

  static invite(input: {
    id: string;
    entityId: string;
    displayName: string;
    email: EmailAddress;
    now: Date;
  }): Result<User, 'empty_display_name'> {
    const displayName = input.displayName.trim();
    if (displayName === '') return err('empty_display_name');
    const { id, entityId } = input;
    return ok(
      new User({
        id,
        entityId,
        displayName,
        email: input.email.value,
        status: 'invited',
        invitationExpiresAt: invitationExpiry(input.now),
      }),
    );
  }

  static restore(props: UserProps): User {
    return new User(props);
  }

  disable(): User {
    const { id, entityId, displayName, email, invitationExpiresAt } = this;
    return new User({
      id,
      entityId,
      displayName,
      email,
      status: 'disabled',
      invitationExpiresAt,
    });
  }
}
