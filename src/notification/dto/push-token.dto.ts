import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, Length, Matches } from 'class-validator';

/**
 * ARENA 22 — request shapes for the authenticated push-token surface.
 *
 * There is deliberately NO customer id field in any of these DTOs: the owner of a token is the
 * authenticated principal, full stop.
 */
export class RegisterPushTokenDto {
  /** Client-minted, keystore-persisted identifier of this app installation. */
  @IsUUID('4')
  installationId!: string;

  /** FCM registration token. Bounded and character-class limited; never echoed back. */
  @IsString()
  @Length(20, 4096)
  @Matches(/^[A-Za-z0-9_:.-]+$/)
  token!: string;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  appVersion?: string;

  @IsOptional()
  @IsString()
  @Length(1, 120)
  deviceModel?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[a-z]{2}(?:-[A-Z]{2})?$/)
  locale?: string;

  /**
   * Installation binding secret, presented only when taking over an installation already bound to
   * a DIFFERENT customer. The FCM token is not accepted as proof of handover.
   *
   * This was missing from the customer DTO while the agent and staff DTOs had it, which made
   * cross-owner handover impossible for customers and left logout as the only route. The three
   * surfaces now accept the same contract.
   */
  @IsOptional()
  @IsString()
  @Length(32, 256)
  @Matches(/^[A-Za-z0-9_-]+$/)
  bindingSecret?: string;

  /**
   * EXPLICIT REBIND (recovery). Set only when this installation can no longer present its current
   * binding secret and the signed-in customer wants it replaced. Never set on an ordinary refresh.
   * Honoured for same-owner rows only; it cannot rebind or evict another customer's installation.
   */
  @IsOptional()
  @IsBoolean()
  resetBinding?: boolean;
}

export class RevokePushTokenDto {
  @IsUUID('4')
  installationId!: string;

  /**
   * Why the token is being retired. Only client-originated reasons are accepted — provider
   * feedback (`PROVIDER_INVALID_TOKEN`) and admin revocation are server-derived and cannot be
   * claimed by an app.
   */
  @IsOptional()
  @IsIn(['USER_LOGOUT', 'ACCOUNT_SWITCH', 'SESSION_EXPIRED'])
  reason?: 'USER_LOGOUT' | 'ACCOUNT_SWITCH' | 'SESSION_EXPIRED';
}

/**
 * ARENA 22 (hardening) — a *pending revocation receipt*.
 *
 * When a device logs out while offline it cannot call the authenticated DELETE. Retrying later
 * would mean keeping the customer's access token on the handset purely for cleanup — a credential
 * retained for exactly the wrong reason. Instead the app asks for a short-lived, single-purpose
 * receipt BEFORE it discards the session, persists only that receipt, and presents it after the
 * next sign-in.
 *
 * The receipt carries no customer identity in its payload and authorizes nothing except revoking
 * one already-known installation of the customer who claims it. Possession is not authority: the
 * server only acts if the claiming principal owns the row.
 */
export class PushPendingRevocationReceiptDto {
  @IsUUID('4')
  installationId!: string;

  @IsIn(['USER_LOGOUT', 'ACCOUNT_SWITCH', 'SESSION_EXPIRED'])
  reason!: 'USER_LOGOUT' | 'ACCOUNT_SWITCH' | 'SESSION_EXPIRED';
}

export class ClaimPendingRevocationDto {
  /** Opaque receipt token previously issued to this installation. */
  @IsString()
  @Length(32, 512)
  @Matches(/^[A-Za-z0-9_-]+$/)
  receipt!: string;
}

/**
 * ARENA 22 (expansion) — workforce push registration.
 *
 * Deliberately identical in shape to the customer DTO, and deliberately **without** an owner id
 * and **without** an application scope. Both are derived on the server:
 *
 *   owner   := the authenticated principal (agent id, or workforce principal id)
 *   scope   := a constant per authenticated surface (AGENT_ANDROID, STAFF_WEB)
 *
 * A client that could name its own owner or scope could register a destination for somebody else
 * or claim a platform block it does not run on, so neither is accepted, and the global
 * ValidationPipe (`forbidNonWhitelisted`) rejects any attempt to send them.
 */
export class RegisterAgentPushTokenDto {
  @IsUUID('4')
  installationId!: string;

  @IsString()
  @Length(20, 4096)
  @Matches(/^[A-Za-z0-9_:.-]+$/)
  token!: string;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  appVersion?: string;

  @IsOptional()
  @IsString()
  @Length(1, 120)
  deviceModel?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[a-z]{2}(?:-[A-Z]{2})?$/)
  locale?: string;

  /**
   * Installation binding secret, presented only when taking over an installation that is already
   * bound to a DIFFERENT principal. It is the evidence that authorizes a handover — the FCM token
   * is not. Absent for ordinary same-owner registration.
   */
  @IsOptional()
  @IsString()
  @Length(32, 256)
  @Matches(/^[A-Za-z0-9_-]+$/)
  bindingSecret?: string;

  /**
   * EXPLICIT REBIND (recovery). Set only when this installation can no longer present its current
   * binding secret and the signed-in owner wants it replaced. Never set this on an ordinary
   * refresh: a retry with a verifier present issues nothing, and only this flag rotates one.
   *
   * It cannot rebind or evict another principal's installation — the cross-owner branch requires
   * the existing secret regardless of this flag.
   */
  @IsOptional()
  @IsBoolean()
  resetBinding?: boolean;
}

/**
 * Staff browser (Web Push) registration.
 *
 * `browser` is a *hint* used only for operator diagnostics; it is not trusted to select the
 * platform block. The platform is a property of the route, not of the client's claim.
 */
export class RegisterStaffPushTokenDto {
  @IsUUID('4')
  installationId!: string;

  @IsString()
  @Length(20, 4096)
  @Matches(/^[A-Za-z0-9_:.-]+$/)
  token!: string;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  appVersion?: string;

  @IsOptional()
  @IsString()
  @Length(1, 120)
  deviceModel?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[a-z]{2}(?:-[A-Z]{2})?$/)
  locale?: string;

  /**
   * Installation binding secret, presented only when taking over an installation that is already
   * bound to a DIFFERENT principal. It is the evidence that authorizes a handover — the FCM token
   * is not. Absent for ordinary same-owner registration.
   */
  @IsOptional()
  @IsString()
  @Length(32, 256)
  @Matches(/^[A-Za-z0-9_-]+$/)
  bindingSecret?: string;

  /**
   * EXPLICIT REBIND (recovery). Set only when this installation can no longer present its current
   * binding secret and the signed-in owner wants it replaced. Never set this on an ordinary
   * refresh: a retry with a verifier present issues nothing, and only this flag rotates one.
   *
   * It cannot rebind or evict another principal's installation — the cross-owner branch requires
   * the existing secret regardless of this flag.
   */
  @IsOptional()
  @IsBoolean()
  resetBinding?: boolean;
}
