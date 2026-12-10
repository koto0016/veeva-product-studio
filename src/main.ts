import './styles.css';
import { GitHubWorkspaceProvider } from './providers/githubProvider';
import { StudioApp } from './ui/studioApp';

const provider = new GitHubWorkspaceProvider({
  owner: 'koto0016',
  repo: 'veeva-product-studio',
  branch: 'main',
});

const root = document.getElementById('app');
if (root) {
  const app = new StudioApp(root, provider);
  void app.init();
}
