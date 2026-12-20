# MRIDHA GROUP Employee ID System

A static employee verification and GitHub-powered admin system. No backend server is required.

## Deploy on GitHub Pages

1. Create a **public GitHub repository** (for example, `employee-id`).
2. Upload everything in this folder to the repository root, preserving `photos/` and `cards/`.
3. In the repository, open **Settings → Pages**.
4. Under **Build and deployment**, choose **Deploy from a branch**, select `main` and `/ (root)`, then save.
5. After deployment, use a permanent employee link such as:
   `https://YOUR-USERNAME.github.io/employee-id/index.html?id=EMP000080`
6. Replace the included placeholder `logo.png`, photo, and card images with official JPG/PNG files using the same names.

## Admin setup

Open `admin.html` on the deployed site. Create a fine-grained GitHub Personal Access Token restricted to this repository with **Contents: Read and write** permission. Enter the repository owner, repository name, and token.

Important: the token is stored in browser `localStorage`, as requested. Use the dashboard only on a trusted private device, keep the token narrowly scoped, set an expiration, and log out when finished. GitHub Pages is public; never put a PAT directly into source files.

## Adding records manually

Each record in `data.json` uses a permanent unique `id`. Matching assets should be:

- `photos/{ID}.jpg`
- `cards/{ID}_front.jpg`
- `cards/{ID}_back.jpg`

Never change an existing employee ID after printing its QR code. Other details and images can be updated safely.
