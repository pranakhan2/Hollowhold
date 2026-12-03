// Block ids, names, colours and what digging each block takes and gives (config/blocks.json).
import{CFG}from'../config.js';
const H=96,BASE=30;
const AIR=0,STONE=1,DIRT=2,GRASS=3,SAND=4,GRAVEL=5,SNOW=6,WATER=7,COAL=8,IRON=9,GOLD=10,BEDROCK=11,CLAY=12;
const NAMES=['Air','Stone','Dirt','Grass','Sand','Gravel','Snow','Water','Coal seam','Iron ore','Gold vein','Bedrock','Clay'];
const COL=[[0,0,0],[124,126,130],[122,86,54],[96,152,62],[219,203,140],[141,133,128],[240,244,247],[40,98,152],[54,54,60],[184,128,96],[226,180,58],[50,50,56],[150,160,172]];
const SIDE=COL.slice();SIDE[GRASS]=COL[DIRT];SIDE[SNOW]=COL[STONE];
const OP=new Uint8Array(16);for(let b=1;b<=12;b++)OP[b]=b===WATER?0:1;
const minable=b=>b!==AIR&&b!==WATER&&b!==BEDROCK;
const BLOCK_ID={air:AIR,stone:STONE,dirt:DIRT,grass:GRASS,sand:SAND,gravel:GRAVEL,snow:SNOW,water:WATER,coal:COAL,iron:IRON,gold:GOLD,bedrock:BEDROCK,clay:CLAY};
// DROP[block] = {item, chance}; DIG_T[block] = seconds to dig
const DROP={},DIG_T={};
for(const[name,b]of Object.entries(CFG.blocks)){const id=BLOCK_ID[name];if(id===undefined)throw new Error(`config/blocks.json: unknown block "${name}"`);
  if(b.digTime!==undefined)DIG_T[id]=b.digTime;if(b.drop)DROP[id]={item:b.drop,chance:b.dropChance??1}}

export{H,BASE,AIR,STONE,DIRT,GRASS,SAND,GRAVEL,SNOW,WATER,COAL,IRON,GOLD,BEDROCK,CLAY,NAMES,COL,SIDE,OP,BLOCK_ID,minable,DROP,DIG_T};
