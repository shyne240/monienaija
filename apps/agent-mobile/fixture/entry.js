// Fixture-only entry point. It is NOT the production entry (App.tsx is); package.json points here
// only while the harness is being run locally, and that change is reverted afterwards.
import { registerRootComponent } from 'expo';
import AppFixture from './AppFixture';

registerRootComponent(AppFixture);
