import '@fontsource-variable/geist/index.css';
import '@fontsource-variable/geist-mono/index.css';
import './style.css';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { createApp } from 'vue';
import { Refusal } from './api/call-api';
import { forgetEverything, pinia, queryClient } from './api/query-client';
import App from './App.vue';
import { router, toSignIn } from './router';

// A session can end while a page is open, for example when the password changes elsewhere. The
// router asks for the session itself, before it opens a page.
queryClient.getQueryCache().config.onError = (error, query) => {
  if (query.queryKey[0] === 'session') return;
  if (!(error instanceof Refusal) || error.status !== 401) return;
  void router.push(toSignIn(router.currentRoute.value.fullPath)).then(() => {
    forgetEverything();
  });
};

const app = createApp(App).use(pinia).use(router).use(VueQueryPlugin, { queryClient });
// Nothing is drawn before it is known who is signed in. When the first page cannot be loaded, the app
// says so instead.
await router.isReady().catch(() => undefined);
app.mount('#app');
