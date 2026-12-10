const EMAIL_REGEX = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;
const TLD_REGEX = /\.[A-Za-z]{2,24}$/;

const BLOCKED_WORDS = [
  "fuck",
  "shit",
  "bitch",
  "asshole",
  "bastard",
  "dick",
  "pussy",
  "cunt",
  "whore",
  "slut",
  "faggot",
  "retard",
  "nigger",
  "nigga",
  "kike",
  "chink",
  "spic",
  "cock",
  "porn",
  "nazi",
];

const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_AVATAR_DATA_URL_CHARS = 11_500;

function normalizeForProfanity(input: string): string {
  return input
    .toLowerCase()
    .replace(/0/g, "o")
    .replace(/1|!/g, "i")
    .replace(/3/g, "e")
    .replace(/4|@/g, "a")
    .replace(/5|\$/g, "s")
    .replace(/7/g, "t")
    .replace(/[^a-z]/g, "");
}

export function validateEmail(rawEmail: string): string | undefined {
  const trimmed = rawEmail.trim();
  if (!trimmed) {
    return "Enter your email address.";
  }
  if (trimmed.length > 254) {
    return "Email address is too long (maximum 254 characters).";
  }
  if (trimmed.includes("..") || !EMAIL_REGEX.test(trimmed) || !TLD_REGEX.test(trimmed)) {
    return "Enter a valid email address (for example, alex@gmail.com).";
  }
  return undefined;
}

export function validateDisplayName(rawName: string): string | undefined {
  const trimmed = rawName.trim();
  if (!trimmed) {
    return "Enter a username or display name.";
  }
  if (trimmed.length < 2) {
    return "Display name must be at least 2 characters.";
  }
  if (trimmed.length > 50) {
    return "Display name cannot exceed 50 characters.";
  }
  if (!/^[\p{L}\p{N} ._-]+$/u.test(trimmed)) {
    return "Use only letters, numbers, spaces, dots, hyphens, or underscores.";
  }
  const normalized = normalizeForProfanity(trimmed);
  if (BLOCKED_WORDS.some((word) => normalized.includes(word))) {
    return "This display name contains disallowed language. Choose another name.";
  }
  return undefined;
}

export function validatePasswordForLogin(password: string): string | undefined {
  if (!password) {
    return "Enter your password.";
  }
  if (password.length > 128) {
    return "Password is too long.";
  }
  return undefined;
}

export function validatePasswordForRegister(password: string): string | undefined {
  if (!password) {
    return "Create a password.";
  }
  if (password.length < 8) {
    return "Use at least 8 characters for your password.";
  }
  if (password.length > 128) {
    return "Password cannot exceed 128 characters.";
  }
  if (!/[A-Z]/.test(password)) {
    return "Include at least one uppercase letter (A-Z).";
  }
  if (!/[0-9]/.test(password)) {
    return "Include at least one number (0-9).";
  }
  return undefined;
}

export type PasswordChecks = {
  minLength: boolean;
  hasUpper: boolean;
  hasNumber: boolean;
  hasLower: boolean;
  hasSymbol: boolean;
  matches: boolean;
  score: 0 | 1 | 2 | 3 | 4;
  label: "Too short" | "Weak" | "Fair" | "Good" | "Strong";
};

export function getPasswordChecks(password: string, confirmPassword = ""): PasswordChecks {
  const minLength = password.length >= 8;
  const hasUpper = /[A-Z]/.test(password);
  const hasNumber = /[0-9]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasSymbol = /[^A-Za-z0-9]/.test(password);
  const matches = password.length > 0 && password === confirmPassword;

  let rawScore = 0;
  if (minLength) rawScore += 1;
  if (hasUpper && hasNumber) rawScore += 1;
  if (hasLower && password.length >= 10) rawScore += 1;
  if (hasSymbol || password.length >= 14) rawScore += 1;

  const score = Math.min(4, password.length === 0 ? 0 : rawScore) as 0 | 1 | 2 | 3 | 4;
  const labels: Record<PasswordChecks["score"], PasswordChecks["label"]> = {
    0: "Too short",
    1: "Weak",
    2: "Fair",
    3: "Good",
    4: "Strong",
  };

  return {
    minLength,
    hasUpper,
    hasNumber,
    hasLower,
    hasSymbol,
    matches,
    score,
    label: labels[score],
  };
}

export function getInitials(displayName?: string, email?: string): string {
  const source = (displayName || email || "R").trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export async function processAvatarFile(file: File): Promise<string> {
  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    throw new Error("Unsupported image type. Choose a JPG, PNG, or WebP file.");
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error("Image is too large. Choose a photo smaller than 5 MB.");
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read the selected image."));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("The selected file is not a valid image."));
    image.src = dataUrl;
  });

  const minSide = Math.min(img.width, img.height);
  const sx = (img.width - minSide) / 2;
  const sy = (img.height - minSide) / 2;

  const attempts: Array<[number, number]> = [
    [160, 0.78],
    [160, 0.65],
    [128, 0.72],
    [128, 0.56],
    [96, 0.52],
  ];

  for (const [size, quality] of attempts) {
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Image processing is unavailable in this browser.");
    }
    ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
    const encoded = canvas.toDataURL("image/jpeg", quality);
    if (encoded.length <= MAX_AVATAR_DATA_URL_CHARS) {
      return encoded;
    }
  }

  throw new Error("Could not compress this photo small enough. Try a simpler image.");
}
