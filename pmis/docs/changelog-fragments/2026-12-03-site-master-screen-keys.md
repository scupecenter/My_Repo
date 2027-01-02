## Site Master screen keys in the front end (DAY1-6, code part, contract 0.15.4632)

The front end now sends the screen keys `site-master-<menu>` for the saved view and filter builder in Site Master lists instead of the old key `site360-<menu>`. The server has stored them under the new name since 0.15.75 and still reads the old key as the new one for one release, so no saved views are affected. Front-end and code change only: no change to the database or permissions.
