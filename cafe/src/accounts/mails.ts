// The mails that the café writes. The token comes after a #: browsers don't send that part to any server,
// so it doesn't end up in log files.
export type Mail = { to: string; subject: string; text: string };
export type SendMail = (mail: Mail) => Promise<void>;

const NOT_YOU = "If that wasn't you, you don't have to do anything.";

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
});

// Until there's a real mail service: the mail appears where the program runs.
export const printMail: SendMail = async ({ to, subject, text }) => {
  console.log(`\n--- Mail to ${to} ---\n${subject}\n\n${text}\n---\n`);
};
