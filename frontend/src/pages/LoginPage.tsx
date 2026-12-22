import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { useNavigate } from "react-router";
import { Button } from "../components/Button";
import { CharCount, TextField } from "../components/Field";
import {
  AuthApiError,
  fetchMeRequest,
  loginRequest,
  logoutRequest,
  registerRequest,
  updateProfileRequest,
} from "../lib/auth-api";
import {
  getStoredAvatar,
  setStoredAvatar,
  updateAuthSession,
  useAuthSession,
} from "../lib/auth-session";
import {
  getInitials,
  getPasswordChecks,
  processAvatarFile,
  validateDisplayName,
  validateEmail,
  validatePasswordForLogin,
  validatePasswordForRegister,
} from "../lib/auth-validation";

type AuthMode = "login" | "register";
type RegisterStep = 1 | 2;

function AvatarCircle({
  avatarUrl,
  displayName,
  email,
  sizeClass = "size-16 text-lg",
}: {
  avatarUrl?: string | null;
  displayName?: string;
  email?: string;
  sizeClass?: string;
}) {
  if (avatarUrl) {
    return (
      <img
        src={avatarUrl}
        alt={displayName ? `${displayName} profile photo` : "Profile photo"}
        className={`${sizeClass} shrink-0 rounded-full border border-line object-cover`}
      />
    );
  }
  return (
    <div
      aria-hidden="true"
      className={`${sizeClass} grid shrink-0 place-items-center rounded-full bg-ink font-display font-bold text-accent`}
    >
      {getInitials(displayName, email)}
    </div>
  );
}

function StrengthBar({ score, label }: { score: 0 | 1 | 2 | 3 | 4; label: string }) {
  const tone =
    score <= 1
      ? "bg-danger"
      : score === 2
        ? "bg-warn"
        : score === 3
          ? "bg-olive"
          : "bg-live";

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-label">
        <span className="text-muted">Password strength</span>
        <span className="font-bold text-ink">{label}</span>
      </div>
      <div className="grid grid-cols-4 gap-1.5" aria-hidden="true">
        {[1, 2, 3, 4].map((segment) => (
          <div
            key={segment}
            className={`h-1.5 rounded-full transition-colors ${
              score >= segment ? tone : "bg-sand"
            }`}
          />
        ))}
      </div>
    </div>
  );
}

function RuleItem({ met, text }: { met: boolean; text: string }) {
  return (
    <li className={`flex items-center gap-1.5 text-label ${met ? "text-olive" : "text-muted"}`}>
      <span
        aria-hidden="true"
        className={`inline-grid size-3.5 place-items-center rounded-full text-meta font-bold ${
          met ? "bg-accent text-ink" : "border border-line text-faint"
        }`}
      >
        {met ? "✓" : "•"}
      </span>
      <span>{text}</span>
    </li>
  );
}

export function LoginPage() {
  const navigate = useNavigate();
  const session = useAuthSession();

  // Auth mode & wizard state
  const [mode, setMode] = useState<AuthMode>("login");
  const [registerStep, setRegisterStep] = useState<RegisterStep>(1);

  // Auth form fields
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);

  // Validation & server errors
  const [emailError, setEmailError] = useState<string | undefined>();
  const [displayNameError, setDisplayNameError] = useState<string | undefined>();
  const [passwordError, setPasswordError] = useState<string | undefined>();
  const [confirmError, setConfirmError] = useState<string | undefined>();
  const [avatarError, setAvatarError] = useState<string | undefined>();
  const [bannerError, setBannerError] = useState<string | undefined>();
  const [duplicateEmailDetected, setDuplicateEmailDetected] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Signed-in account editor state
  const [editName, setEditName] = useState("");
  const [editAvatar, setEditAvatar] = useState<string | null>(null);
  const [editNameError, setEditNameError] = useState<string | undefined>();
  const [editAvatarError, setEditAvatarError] = useState<string | undefined>();
  const [profileNotice, setProfileNotice] = useState<string | undefined>();
  const [profileError, setProfileError] = useState<string | undefined>();
  const [savingProfile, setSavingProfile] = useState(false);

  const registerFileInputRef = useRef<HTMLInputElement | null>(null);
  const accountFileInputRef = useRef<HTMLInputElement | null>(null);

  // Hydrate full user record from /api/auth/me when signed in
  useEffect(() => {
    if (!session) return;
    setEditName(session.displayName || "");
    setEditAvatar(session.avatarUrl ?? getStoredAvatar(session.userId));

    if (session.email && session.displayName) return;

    let cancelled = false;
    fetchMeRequest(session.accessToken)
      .then((user) => {
        if (cancelled) return;
        const avatar = user.avatarUrl ?? getStoredAvatar(user.id);
        updateAuthSession({
          email: user.email,
          displayName: user.displayName,
          avatarUrl: avatar,
        });
        setEditName(user.displayName);
        setEditAvatar(avatar);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [session?.userId, session?.accessToken]);

  function resetAllErrors() {
    setEmailError(undefined);
    setDisplayNameError(undefined);
    setPasswordError(undefined);
    setConfirmError(undefined);
    setAvatarError(undefined);
    setBannerError(undefined);
    setDuplicateEmailDetected(false);
  }

  function switchMode(nextMode: AuthMode) {
    setMode(nextMode);
    setRegisterStep(1);
    setPassword("");
    setConfirmPassword("");
    setShowPassword(false);
    resetAllErrors();
  }

  function handleKeyEvent(e: KeyboardEvent<HTMLInputElement>) {
    setCapsLockOn(e.getModifierState("CapsLock"));
  }

  async function handleAvatarPick(
    e: ChangeEvent<HTMLInputElement>,
    target: "register" | "account",
  ) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    if (target === "register") {
      setAvatarError(undefined);
    } else {
      setEditAvatarError(undefined);
      setProfileNotice(undefined);
    }

    try {
      const processed = await processAvatarFile(file);
      if (target === "register") {
        setAvatarPreview(processed);
      } else {
        setEditAvatar(processed);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not process that image.";
      if (target === "register") {
        setAvatarError(msg);
      } else {
        setEditAvatarError(msg);
      }
    }
  }

  function handleRegisterNext() {
    const nextNameErr = validateDisplayName(displayName);
    const nextEmailErr = validateEmail(email);
    setDisplayNameError(nextNameErr);
    setEmailError(nextEmailErr);
    setBannerError(undefined);
    setDuplicateEmailDetected(false);

    if (!nextNameErr && !nextEmailErr) {
      setRegisterStep(2);
    }
  }

  async function handleLoginSubmit(e: FormEvent) {
    e.preventDefault();
    const nextEmailErr = validateEmail(email);
    const nextPassErr = validatePasswordForLogin(password);
    setEmailError(nextEmailErr);
    setPasswordError(nextPassErr);
    setBannerError(undefined);
    if (nextEmailErr || nextPassErr) return;

    setSubmitting(true);
    try {
      await loginRequest({ email, password });
      navigate("/dashboard");
    } catch (err) {
      if (err instanceof AuthApiError) {
        if (err.field === "email") setEmailError(err.message);
        else if (err.field === "password") setPasswordError(err.message);
        else setBannerError(err.message);
      } else {
        setBannerError("Unexpected error signing in. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRegisterSubmit(e: FormEvent) {
    e.preventDefault();
    if (registerStep === 1) {
      handleRegisterNext();
      return;
    }

    const nextNameErr = validateDisplayName(displayName);
    const nextEmailErr = validateEmail(email);
    const nextPassErr = validatePasswordForRegister(password);
    const nextConfirmErr =
      !confirmPassword
        ? "Confirm your password."
        : confirmPassword !== password
          ? "Passwords do not match."
          : undefined;

    setDisplayNameError(nextNameErr);
    setEmailError(nextEmailErr);
    setPasswordError(nextPassErr);
    setConfirmError(nextConfirmErr);
    setBannerError(undefined);
    setDuplicateEmailDetected(false);

    if (nextNameErr || nextEmailErr) {
      setRegisterStep(1);
      return;
    }
    if (nextPassErr || nextConfirmErr) return;

    setSubmitting(true);
    try {
      await registerRequest({
        email,
        displayName,
        password,
        avatarUrl: avatarPreview,
      });
      navigate("/dashboard");
    } catch (err) {
      if (err instanceof AuthApiError) {
        if (err.code === "EMAIL_ALREADY_EXISTS") {
          setDuplicateEmailDetected(true);
          setBannerError(err.message);
        } else if (err.field === "email") {
          setEmailError(err.message);
          setRegisterStep(1);
        } else if (err.field === "displayName") {
          setDisplayNameError(err.message);
          setRegisterStep(1);
        } else if (err.field === "password") {
          setPasswordError(err.message);
        } else {
          setBannerError(err.message);
        }
      } else {
        setBannerError("Unexpected error creating your account. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    if (!session) return;

    const nameErr = validateDisplayName(editName);
    setEditNameError(nameErr);
    setProfileError(undefined);
    setProfileNotice(undefined);
    if (nameErr) return;

    setSavingProfile(true);
    try {
      setStoredAvatar(session.userId, editAvatar);
      const result = await updateProfileRequest(session.accessToken, {
        displayName: editName.trim(),
        avatarUrl: editAvatar,
      });
      setProfileNotice(
        result.syncedToDatabase
          ? "Profile changes saved to your account."
          : "Profile updated for this session. Add PATCH /api/auth/me on the backend to persist across devices.",
      );
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : "Could not save profile changes.");
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleLogout() {
    if (!session) return;
    setSubmitting(true);
    try {
      await logoutRequest(session.accessToken);
      setMode("login");
      setRegisterStep(1);
      setPassword("");
      setConfirmPassword("");
      resetAllErrors();
    } finally {
      setSubmitting(false);
    }
  }

  // ---------------- SIGNED-IN ACCOUNT HUB ----------------
  if (session) {
    return (
      <section className="mx-auto max-w-xl py-10 sm:py-14">
        <div className="rounded-2xl border border-line bg-card p-6 shadow-[0_12px_36px_-18px_rgba(0,0,0,0.12)] sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-6">
            <div className="flex min-w-0 items-center gap-4 [overflow-wrap:anywhere]">
              <AvatarCircle
                avatarUrl={editAvatar}
                displayName={editName || session.displayName}
                email={session.email}
                sizeClass="size-16 text-lg"
              />
              <div>
                <p className="text-meta font-bold tracking-[0.9px] text-olive">ROOM ACCOUNT</p>
                <h1 className="mt-0.5 font-display text-2xl font-bold tracking-[-0.8px] text-ink">
                  {session.displayName || "Your Account"}
                </h1>
                <p className="text-xs text-muted">{session.email || "Verified session"}</p>
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-label font-bold text-ink">
              <span className="size-2 rounded-full bg-live" aria-hidden="true" />
              Signed in
            </span>
          </div>

          <form onSubmit={handleSaveProfile} noValidate className="mt-6 space-y-5">
            <div>
              <p className="text-label font-bold text-muted">Profile photo (optional)</p>
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <input
                  ref={accountFileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => handleAvatarPick(e, "account")}
                  className="hidden"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => accountFileInputRef.current?.click()}
                >
                  {editAvatar ? "Change photo" : "Upload photo"}
                </Button>
                {editAvatar && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setEditAvatar(null);
                      setEditAvatarError(undefined);
                    }}
                  >
                    Remove
                  </Button>
                )}
                <span className="text-label text-muted">JPG, PNG, or WebP · max 5 MB</span>
              </div>
              {editAvatarError && (
                <p role="alert" className="mt-1.5 text-label text-danger">
                  {editAvatarError}
                </p>
              )}
            </div>

            <TextField
              label="Display name"
              type="text"
              maxLength={50}
              value={editName}
              aside={<CharCount value={editName} max={50} />}
              onChange={(e) => {
                setEditName(e.target.value);
                if (editNameError) setEditNameError(undefined);
                if (profileNotice) setProfileNotice(undefined);
              }}
              onBlur={() => setEditNameError(validateDisplayName(editName))}
              error={editNameError}
            />

            <div className="grid gap-3 rounded-lg border border-line bg-surface p-3.5 text-xs sm:grid-cols-2">
              <div>
                <p className="text-meta font-bold tracking-[0.6px] text-faint">EMAIL</p>
                <p className="mt-0.5 font-medium text-ink">{session.email || "—"}</p>
              </div>
              <div>
                <p className="text-meta font-bold tracking-[0.6px] text-faint">ACCOUNT ID</p>
                <p className="mt-0.5 break-all font-mono text-label text-muted">{session.userId}</p>
              </div>
            </div>

            {profileError && (
              <p
                role="alert"
                className="rounded-lg border border-danger-line bg-danger-bg px-3.5 py-2.5 text-xs font-medium text-danger"
              >
                {profileError}
              </p>
            )}
            {profileNotice && (
              <p
                role="status"
                className="rounded-lg border border-olive bg-positive-bg px-3.5 py-2.5 text-xs font-medium text-ink"
              >
                {profileNotice}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
              <div className="flex flex-wrap gap-2.5">
                <Button type="submit" disabled={savingProfile}>
                  {savingProfile ? "Saving..." : "Save changes"}
                </Button>
                <Button type="button" variant="outline" onClick={() => navigate("/dashboard")}>
                  Dashboard
                </Button>
                <Button type="button" variant="outline" onClick={() => navigate("/history")}>
                  History
                </Button>
              </div>
              <Button type="button" variant="danger" disabled={submitting} onClick={handleLogout}>
                {submitting ? "Signing out..." : "Sign out"}
              </Button>
            </div>
          </form>
        </div>
      </section>
    );
  }

  // ---------------- SIGN IN & 2-STEP CREATE ACCOUNT ----------------
  const checks = getPasswordChecks(password, confirmPassword);
  const passwordToggleButton = (
    <button
      type="button"
      onClick={() => setShowPassword((prev) => !prev)}
      className="min-h-6 text-label font-bold text-muted underline-offset-2 hover:text-ink hover:underline"
    >
      {showPassword ? "Hide" : "Show"}
    </button>
  );

  return (
    <section className="mx-auto max-w-[440px] py-10 sm:py-16">
      <div className="rounded-2xl border border-line bg-card p-6 shadow-[0_14px_40px_-18px_rgba(0,0,0,0.12)] sm:p-9">
        {/* Brand Header */}
        <div className="text-center">
          <div className="mx-auto grid size-10 place-items-center rounded-[12px] bg-ink font-display text-2xl font-extrabold text-accent">
            r.
          </div>
          <h1 className="mt-4 font-display text-[26px] font-bold tracking-[-1px] text-ink">
            {mode === "login"
              ? "Sign in"
              : registerStep === 1
                ? "Create your account"
                : "Finish setting up"}
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-muted">
            {mode === "login"
              ? "Use your Room account to join live debates and view results."
              : registerStep === 1
                ? "Step 1 of 2 · Choose your display name and email."
                : "Step 2 of 2 · Add an optional photo and secure your password."}
          </p>
        </div>

        {/* Mode Switcher Tabs */}
        <div
          className="mt-6 grid grid-cols-2 rounded-lg border border-line bg-surface p-1"
          role="tablist"
          aria-label="Authentication mode"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === "login"}
            onClick={() => switchMode("login")}
            className={`min-h-11 rounded-md px-1 py-2 text-sm font-bold transition-colors ${
              mode === "login" ? "bg-ink text-white shadow-xs" : "text-muted hover:text-ink"
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "register"}
            onClick={() => switchMode("register")}
            className={`min-h-11 rounded-md px-1 py-2 text-sm font-bold transition-colors ${
              mode === "register" ? "bg-ink text-white shadow-xs" : "text-muted hover:text-ink"
            }`}
          >
            Create account
          </button>
        </div>

        {/* Error Banner */}
        {bannerError && (
          <div
            role="alert"
            className="mt-5 rounded-lg border border-danger-line bg-danger-bg px-3.5 py-3 text-xs leading-relaxed text-danger"
          >
            <p className="font-bold">{bannerError}</p>
            {duplicateEmailDetected && (
              <button
                type="button"
                onClick={() => {
                  setMode("login");
                  setRegisterStep(1);
                  setPassword("");
                  setConfirmPassword("");
                  resetAllErrors();
                }}
                className="mt-2 font-bold text-ink underline underline-offset-2"
              >
                Sign in with {email.trim()} instead →
              </button>
            )}
          </div>
        )}

        {/* LOGIN FORM */}
        {mode === "login" ? (
          <form onSubmit={handleLoginSubmit} noValidate className="mt-6 space-y-4">
            <TextField
              label="Email address"
              type="email"
              placeholder="name@example.com"
              maxLength={254}
              autoComplete="email"
              autoFocus
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (emailError) setEmailError(undefined);
                if (bannerError) setBannerError(undefined);
              }}
              onBlur={() => {
                if (email.trim()) setEmailError(validateEmail(email));
              }}
              error={emailError}
            />

            <TextField
              label="Password"
              type={showPassword ? "text" : "password"}
              placeholder="Enter your password"
              maxLength={128}
              autoComplete="current-password"
              aside={passwordToggleButton}
              hint={capsLockOn ? "Caps Lock is on." : undefined}
              value={password}
              onKeyDown={handleKeyEvent}
              onKeyUp={handleKeyEvent}
              onChange={(e) => {
                setPassword(e.target.value);
                if (passwordError) setPasswordError(undefined);
                if (bannerError) setBannerError(undefined);
              }}
              error={passwordError}
            />

            <Button type="submit" disabled={submitting} className="mt-2 w-full">
              {submitting ? "Signing in..." : "Sign in"}
            </Button>

            <p className="pt-2 text-center text-xs text-muted">
              New to Room?{" "}
              <button
                type="button"
                onClick={() => switchMode("register")}
                className="font-bold text-ink underline-offset-2 hover:underline"
              >
                Create an account
              </button>
            </p>
          </form>
        ) : (
          /* REGISTER 2-STEP FORM */
          <form onSubmit={handleRegisterSubmit} noValidate className="mt-6 space-y-4">
            {registerStep === 1 ? (
              <>
                <TextField
                  label="Username / Display name"
                  type="text"
                  placeholder="How others will see you"
                  maxLength={50}
                  autoComplete="nickname"
                  autoFocus
                  aside={<CharCount value={displayName} max={50} />}
                  hint="2-50 characters. Letters, numbers, spaces, dots, hyphens, or underscores."
                  value={displayName}
                  onChange={(e) => {
                    setDisplayName(e.target.value);
                    if (displayNameError) setDisplayNameError(undefined);
                  }}
                  onBlur={() => setDisplayNameError(validateDisplayName(displayName))}
                  error={displayNameError}
                />

                <TextField
                  label="Email address"
                  type="email"
                  placeholder="name@example.com"
                  maxLength={254}
                  autoComplete="email"
                  hint="You'll use this email to sign in and keep your debate history."
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (emailError) setEmailError(undefined);
                  }}
                  onBlur={() => setEmailError(validateEmail(email))}
                  error={emailError}
                />

                <Button type="submit" className="mt-2 w-full">
                  Continue
                </Button>
              </>
            ) : (
              <>
                {/* Identity Summary Pill */}
                <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface px-3.5 py-2.5">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <AvatarCircle
                      avatarUrl={avatarPreview}
                      displayName={displayName}
                      email={email}
                      sizeClass="size-8 text-xs"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-ink">{displayName.trim()}</p>
                      <p className="truncate text-label text-muted">{email.trim().toLowerCase()}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setRegisterStep(1)}
                    className="shrink-0 text-label font-bold text-ink underline-offset-2 hover:underline"
                  >
                    Edit
                  </button>
                </div>

                {/* Optional Photo Picker */}
                <div className="rounded-xl border border-dashed border-line bg-surface/60 p-3.5">
                  <div className="flex items-center gap-3.5">
                    <AvatarCircle
                      avatarUrl={avatarPreview}
                      displayName={displayName}
                      email={email}
                      sizeClass="size-13 text-sm"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-label font-bold text-ink">
                        Profile photo <span className="font-normal text-muted">(optional)</span>
                      </p>
                      <p className="mt-0.5 text-label text-muted">
                        JPG, PNG, or WebP up to 5 MB.
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <input
                          ref={registerFileInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={(e) => handleAvatarPick(e, "register")}
                          className="hidden"
                        />
                        <button
                          type="button"
                          onClick={() => registerFileInputRef.current?.click()}
                          className="rounded border border-line-strong bg-card px-2.5 py-1 text-label font-bold text-ink transition-colors hover:bg-surface"
                        >
                          {avatarPreview ? "Change photo" : "Choose photo"}
                        </button>
                        {avatarPreview && (
                          <button
                            type="button"
                            onClick={() => {
                              setAvatarPreview(null);
                              setAvatarError(undefined);
                            }}
                            className="rounded px-2 py-1 text-label font-bold text-danger hover:underline"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                  {avatarError && (
                    <p role="alert" className="mt-2 text-label text-danger">
                      {avatarError}
                    </p>
                  )}
                </div>

                <TextField
                  label="Password"
                  type={showPassword ? "text" : "password"}
                  placeholder="Create a strong password"
                  maxLength={128}
                  autoComplete="new-password"
                  autoFocus
                  aside={passwordToggleButton}
                  hint={capsLockOn ? "Caps Lock is on." : undefined}
                  value={password}
                  onKeyDown={handleKeyEvent}
                  onKeyUp={handleKeyEvent}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (passwordError) setPasswordError(undefined);
                    if (confirmError) setConfirmError(undefined);
                  }}
                  onBlur={() => setPasswordError(validatePasswordForRegister(password))}
                  error={passwordError}
                />

                <TextField
                  label="Confirm password"
                  type={showPassword ? "text" : "password"}
                  placeholder="Re-enter your password"
                  maxLength={128}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    if (confirmError) setConfirmError(undefined);
                  }}
                  onBlur={() => {
                    if (confirmPassword && confirmPassword !== password) {
                      setConfirmError("Passwords do not match.");
                    }
                  }}
                  error={confirmError}
                />

                {/* Live Strength & Checklist */}
                <div className="space-y-2.5 rounded-xl border border-line bg-surface p-3.5">
                  <StrengthBar score={checks.score} label={checks.label} />
                  <ul className="grid grid-cols-2 gap-1.5">
                    <RuleItem met={checks.minLength} text="8+ characters" />
                    <RuleItem met={checks.hasUpper} text="1 uppercase letter" />
                    <RuleItem met={checks.hasNumber} text="1 number" />
                    <RuleItem met={checks.matches} text="Passwords match" />
                  </ul>
                </div>

                <div className="flex gap-2.5 pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setRegisterStep(1)}
                    className="w-1/3"
                  >
                    Back
                  </Button>
                  <Button type="submit" disabled={submitting} className="w-2/3">
                    {submitting ? "Creating account..." : "Create account"}
                  </Button>
                </div>
              </>
            )}

            <p className="pt-2 text-center text-xs text-muted">
              Already have an account?{" "}
              <button
                type="button"
                onClick={() => switchMode("login")}
                className="font-bold text-ink underline-offset-2 hover:underline"
              >
                Sign in
              </button>
            </p>
          </form>
        )}
      </div>
    </section>
  );
}
