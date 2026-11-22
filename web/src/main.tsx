import React from 'react'
import ReactDOM from 'react-dom/client'
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client'
import './lib/supabase'
import './lib/cache-adapter'
import { SessionProvider } from './store/session-context'
import { queryClient, EiyuProvider } from './store/eiyu-store'
import { QUERY_CACHE_BUSTER, QUERY_CACHE_MAX_AGE, persister, shouldPersistQuery } from './store/query-persistence'
import App from './App'
import './index.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <SessionProvider>
      <PersistQueryClientProvider
        client={queryClient}
        persistOptions={{
          persister,
          maxAge: QUERY_CACHE_MAX_AGE,
          buster: QUERY_CACHE_BUSTER,
          dehydrateOptions: { shouldDehydrateQuery: shouldPersistQuery },
        }}>
        <EiyuProvider>
          <App />
        </EiyuProvider>
      </PersistQueryClientProvider>
    </SessionProvider>
  </React.StrictMode>,
)
