// The mails that the café writes. The token comes after a #: browsers don't send that part to any server,
// so it doesn't end up in log files.
import type { Role } from './roles.ts';

export type Mail = { to: string; subject: string; text: string };
export type SendMail = (mail: Mail) => Promise<void>;

const NOT_YOU = "If that wasn't you, you don't have to do anything.";

const NEW_ROLE: Record<Role, string> = {
  customer: "You don't work at Meera's café any more. Your account stays, for ordering.",
  staff: "Your role at Meera's café is now: staff.",
  manager: "Your role at Meera's café is now: manager.",
};

export const mails = (appUrl: string) => ({
  // Not a word that a stranger has typed in: this goes to an address that may not be theirs.
  finishSignup: (to: string, token: string): Mail => ({
    to,
    subject: "Your account at Meera's café",
    text: `Choose a password, and your account is ready:\n${appUrl}/finish-signup#token=${token}\n\nThe link works for one hour. ${NOT_YOU}`,
  }),
  alreadyThere: (to: string, token: string): Mail => ({
    to,
    subject: "You already have an account at Meera's café",
    text: `Somebody wanted to sign up with this address, but there is an account already.\nForgotten your password? Choose a new one:\n${appUrl}/new-password#token=${token}\n\nThe link works for one hour. ${NOT_YOU}`,
  }),
  resetPassword: (to: string, token: string): Mail => ({
    to,
    subject: "A new password for Meera's café",
    text: `Choose a new password:\n${appUrl}/new-password#token=${token}\n\nThe link works for one hour. ${NOT_YOU}`,
  }),
  passwordChanged: (to: string): Mail => ({
    to,
    subject: 'Your password has been changed',
    text: `Your password at Meera's café has just been changed, and all other devices are logged out.\nIf that wasn't you, choose a new one at once:\n${appUrl}/forgotten-password`,
  }),
  googleConnected: (to: string): Mail => ({
    to,
    subject: "You can now sign in to Meera's café with Google",
    text: `Your account at Meera's café has just been connected with a Google account.\nIf that wasn't you, choose a new password at once. That ends the connection, too:\n${appUrl}/forgotten-password`,
  }),
  newRole: (to: string, role: Role): Mail => ({
    to,
    subject: "Your role at Meera's café has changed",
    text: `${NEW_ROLE[role]}\n\nYou've been logged out everywhere. Please log in again:\n${appUrl}/login`,
  }),
  newManager: (to: string, newOne: string): Mail => ({
    to,
    subject: "There's a new manager at Meera's café",
    text: `${newOne} is a manager now, and may change the menu and everybody's role.\nIf no manager wanted that, somebody is using one of your accounts. Choose a new password at once:\n${appUrl}/forgotten-password`,
  }),
});

// Until there's a real mail service: the mail appears where the program runs.
export const printMail: SendMail = async ({ to, subject, text }) => {
  console.log(`\n--- Mail to ${to} ---\n${subject}\n\n${text}\n---\n`);
};
