/**
 * English copy of the account layer: the shared form, its validation and its failures.
 *
 * Everything the sign-in dialog, the `/login` fallback and the masks say lives here, so the
 * three entry points cannot drift (they used to share `components/auth/messages.ts`, which
 * now holds these keys).
 */
export const auth = {
  'auth.signInTitle': 'Sign in',
  'auth.registerTitle': 'Create account',
  'auth.signInTab': 'Sign in',
  'auth.registerTab': 'Create account',
  'auth.tabsLabel': 'Sign in or create an account',
  'auth.registrationClosedReason':
    'An administrator has closed sign-ups on this instance, so the register tab is '
    + 'unavailable. Ask an administrator to create an account for you.',
  'auth.credentialFailed': 'That username and password combination was not recognised.',
  'auth.captchaFailed':
    'That security code did not match. A fresh code has been generated, please try again.',
  'auth.captchaNotReady': 'The security code is still loading. Wait a moment, then submit again.',
  'auth.registrationClosed':
    'Registration was refused because an administrator has closed sign-ups.',
  'auth.throttled': 'Too many failed attempts. Wait a minute, then try again.',
  'auth.networkFailed':
    'The console API could not be reached. Check that the server is running, then try again.',
  'auth.genericFailed': 'That did not work. Try again.',
  'auth.sessionExpiredNotice':
    'Your session expired. Sign in again to keep working where you left off.',
  'auth.usernameTaken': 'That username is already taken. Choose another one.',
  'auth.signingIn': 'Signing in',
  'auth.creatingAccount': 'Creating account',
  'auth.fields.username': 'Username',
  'auth.fields.usernameHint': '3-32 characters: letters, digits, dot, dash or underscore.',
  'auth.fields.password': 'Password',
  'auth.fields.passwordHint': 'At least 8 characters with one letter and one digit.',
  'auth.fields.displayName': 'Display name',
  'auth.fields.displayNameHint': 'Optional, shown in the top bar.',
  'auth.fields.displayNameListHint': 'Optional. Shown in the top bar and in this list.',
  'auth.fields.captcha': 'Security code',
  'auth.fields.captchaHint':
    'Type the five characters from the image. Click the image for a new code.',
  'auth.placeholder.username': 'your-name',
  'auth.placeholder.passwordSignIn': 'Your password',
  'auth.placeholder.passwordRegister': 'Choose a password',
  'auth.placeholder.displayName': 'Your name',
  'auth.loginPage.signedInTitle': 'Signed in',
  'auth.loginPage.accountTitle': 'Account',
  'auth.loginPage.redirecting': 'Redirecting you to the console.',
  'auth.loginPage.subtitle': 'Sign in, or create a member account.',
  'auth.loginPage.takingYouBack': 'Taking you back to {path}.',
  'auth.login.footNote':
    'The session cookie is HttpOnly and lasts seven days. Guests can browse the console '
    + 'without an account; panel data needs one.',
  'auth.captcha.loadNewCode': 'Load a new security code',
  'auth.captcha.newCode': 'New code',
  'auth.captcha.loadingCode': 'Loading code',
  'auth.captcha.noCode': 'No code loaded',
  'auth.captcha.loadingNew': 'Loading a new security code',
  'auth.captcha.placeholder': '5 characters',
  'auth.captchaLoadFailed':
    'The security code could not be loaded. Click the image to try again.',
  'auth.password.show': 'Show password',
  'auth.password.hide': 'Hide password',
  'auth.loginModal.welcome': 'Welcome back',
  'auth.loginModal.signInDescription':
    'Sign in with your console account to load live panel data.',
  'auth.loginModal.registerDescription':
    'Create a member account. An administrator can promote it later.',
  'auth.loginModal.trust':
    'Session cookies are HttpOnly; credentials are verified by the server only.',
  'auth.validation.usernameRequired': 'Enter a username.',
  'auth.validation.usernameTooShort': 'The username must be at least {min} characters.',
  'auth.validation.usernameTooLong': 'The username must be at most {max} characters.',
  'auth.validation.usernamePattern':
    'Use letters, digits, dot, dash or underscore, starting with a letter or digit.',
  'auth.validation.passwordRequired': 'Enter your password.',
  'auth.validation.passwordTooShort': 'The password must be at least {min} characters.',
  'auth.validation.passwordLetter': 'The password must contain at least one letter.',
  'auth.validation.passwordDigit': 'The password must contain at least one digit.',
  'auth.validation.passwordContainsName': 'The password must not contain the username.',
  'auth.validation.displayNameInvalid': 'Enter a display name or leave the field empty.',
  'auth.validation.displayNameTooLong': 'The display name must be at most {max} characters.',
  'auth.validation.displayNameControl':
    'The display name contains characters that are not allowed.',
  'auth.validation.captchaRequired': 'Enter the security code.',
  'auth.validation.captchaTooLong': 'The security code is at most {max} characters.',
} as const;
