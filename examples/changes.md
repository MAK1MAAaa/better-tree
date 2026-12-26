# 变更清单

仓库：`demo-app`

## 最终变更

- 新建目录 `src/features/auth` — `用户认证`
- 移动 `src/components/LoginForm.tsx` → `src/features/auth/LoginForm.tsx` — `登录表单与输入校验`
- 移动 `src/hooks/useAuth.ts` → `src/features/auth/useAuth.ts` — `管理登录状态和令牌刷新`
