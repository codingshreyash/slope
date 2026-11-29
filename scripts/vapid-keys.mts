/**
 * Generate a VAPID keypair for Web Push.
 *
 * The private key signs the request that authorises Slope to push to a
 * browser's endpoint. It belongs in .env.local beside the encryption key, and
 * nowhere else — anyone holding it can push notifications to devices that
 * subscribed to this deployment.
 */
import webpush from 'web-push';

const keys = webpush.generateVAPIDKeys();

console.log('\nAdd these to .env.local:\n');
console.log(`SLOPE_VAPID_PUBLIC_KEY="${keys.publicKey}"`);
console.log(`SLOPE_VAPID_PRIVATE_KEY="${keys.privateKey}"`);
console.log('\nThe public key is sent to the browser. The private key never leaves the server.\n');
