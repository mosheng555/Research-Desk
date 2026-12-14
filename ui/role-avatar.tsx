import type { Role } from './types';

export function avatarIndex(roles:Role[], chairId:string, roleId:string|null|undefined) {
  if(!roleId)return -1;
  const seat=roles.findIndex(role=>role.id===roleId);
  if(seat<0)return -1;
  const chair=roles.findIndex(role=>role.id===chairId);
  if(chair<0)return seat;
  if(seat===chair)return 0;
  return seat<chair?seat+1:seat;
}

export function RoleAvatar({name,index}:{name:string;index:number}) {
  if(index<0||index>=9)return <span className="role-avatar role-avatar-initial" aria-hidden="true">{name[0]||'?'}</span>;
  return <span className="role-avatar role-avatar-portrait" aria-hidden="true"
    style={{backgroundPosition:`${index%3*50}% ${Math.floor(index/3)*50}%`}}/>;
}
