"""Create one local desktop password without printing it or changing cloud credentials."""
import secrets
from pathlib import Path

root = Path(__file__).resolve().parent
env = root / '.env'
if env.exists():
    print('Local desktop environment already exists; password preserved')
else:
    password = secrets.token_urlsafe(24)
    with env.open('x', encoding='utf-8', newline='\n') as stream:
        stream.write(f'WECHAT_DESKTOP_PASSWORD={password}\n')
    private = root.parent / 'attention-agent/.attention/wechat-local/desktop-login.txt'
    with private.open('x', encoding='utf-8', newline='\n') as stream:
        stream.write(f'Local desktop: http://127.0.0.1:13310/\nUsername: attention\nPassword: {password}\n')
    print('Local desktop password saved in the private deployment directory; value not printed')
