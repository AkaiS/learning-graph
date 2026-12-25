/** How the load of server data went. A reload of data that is already here stays 'loaded'; a retry after a failure is 'loading'. */
export type LoadStatus = 'loading' | 'loaded' | 'failed'
