import { expect, it } from 'vitest';
import { addressesOf, onlyAccount, serves } from './addresses';

const listed = (name: string, domains: string) => JSON.stringify([{ 'Project Name': 'other', 'Project Domains': 'inbox.pages.dev' }, { 'Project Name': name, 'Project Domains': domains }]);

it('gives the address Cloudflare really assigned, never one guessed from the name', () => {
  expect(addressesOf('inbox', listed('inbox', 'inbox-4fz.pages.dev, inbox.example.com'))).toEqual(['inbox-4fz.pages.dev', 'inbox.example.com']);
  expect(addressesOf('inbox', listed('inbox-two', 'inbox-two.pages.dev'))).toBeNull();
});

it('knows the account by what it already serves', () => {
  expect(serves('app.example.com', listed('site', 'site.pages.dev, app.example.com'))).toBe(true);
  expect(serves('app.example.com', listed('site', 'site.pages.dev, my-app.example.com'))).toBe(false);
  expect(serves('app.example.com', '[]')).toBe(false);
});

it('goes no further unless exactly one account is signed in', () => {
  const said = (accounts: string[], loggedIn = true) => JSON.stringify({ loggedIn, email: 'robin@example.com', accounts: accounts.map((name) => ({ name })) });
  expect(onlyAccount(said(['Robin']))).toBe('robin@example.com, Robin');
  expect(onlyAccount(said(['Robin', 'Work']))).toBeNull();
  expect(onlyAccount(said([]))).toBeNull();
  expect(onlyAccount(said(['Robin'], false))).toBeNull();
  expect(onlyAccount(JSON.stringify({ loggedIn: false }))).toBeNull();
});
