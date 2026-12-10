import './styles.css';
import { GitHubCodeStore } from './providers/githubCodeStore';
import { StudioWorkspaceProvider } from './providers/studioProvider';
import { StudioApp } from './ui/studioApp';

const codeStore = new GitHubCodeStore({
  owner: 'koto0016',
  repo: 'veeva-product-studio',
  branch: 'main',
});

const provider = new StudioWorkspaceProvider(codeStore);

const root = document.getElementById('app');
if (root) {
  const app = new StudioApp(root, provider);
  void app.init();
}
