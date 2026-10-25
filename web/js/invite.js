import { mountInvitationPage } from "./invite-page.mjs";

mountInvitationPage({
  doc: document,
  href: window.location.href,
  clipboard: navigator.clipboard,
});
