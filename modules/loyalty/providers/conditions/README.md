# Loyalty Condition Providers

A condition provider evaluates whether a program applies to a given context.

## Contract

```js
class MyCondition extends BaseCondition {
    async check(ctx, db) { return true; }
}
```

- `ctx` fields: `{ owner, customer, member?, order?, lines?, trigger, trigger_data }`.
- Return truthy to pass, falsy to reject.
- Throwing is treated as a failed check — engine logs and skips.

## Registering from another module

In your module's `init(app)`:

```js
const loyalty = require('../loyalty/providers');
loyalty.register('condition', 'btnet_saleman_only',
    require('./loyalty/btnet_saleman_only'),
    { label: 'Riêng khách BTNET Saleman', view: 'cond_btnet_saleman' });
```

The `view` key is the pug snippet name under `modules/loyalty/views/programs/` — you may also provide a fully-qualified `external_view: 'btnet:loyalty/cond_btnet_saleman'` to render from your own module's view folder.
