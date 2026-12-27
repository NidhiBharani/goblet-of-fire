import { test, expect, type Page } from '@playwright/test';
import {signIn} from '../sign-in.js';

const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true});
const link=(page:Page,name:string)=>page.getByRole('link',{name,exact:true});
test('an engineer keeps optional email choices and has no admin controls',async({page})=>{
await signIn(page,'engineer');
await link(page,'People').click();
await expect(page.getByRole('heading',{name:'Members'})).toBeVisible();
await expect(button(page,'Create role')).toHaveCount(0);
await expect(link(page,'View all')).toHaveCount(0);
await page.getByRole('link',{name:/^Account of/}).click();
await expect(page.getByText('Required',{exact:true})).toHaveCount(4);
const shared=page.getByRole('switch',{name:'Shared pages'});
await shared.click();
await expect(shared).not.toBeChecked();
await page.reload();
await expect(shared).toHaveAttribute('aria-checked','false');
await shared.click();
await expect(shared).toBeChecked();
});
