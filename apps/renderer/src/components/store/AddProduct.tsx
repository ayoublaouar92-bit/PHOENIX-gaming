import { useState } from "react";


export default function AddProduct({
  categories,
  onAdd,
}:{
  categories:string[];
  onAdd:(product:any)=>void;
}){


const [name,setName]=useState("");
const [category,setCategory]=useState("");
const [price,setPrice]=useState("");
const [stock,setStock]=useState("");



function save(){

onAdd({

name,
category,
price,
stock

});


setName("");
setPrice("");
setStock("");

}



return (

<div className="
bg-[#101018]
border
border-purple-500/20
rounded-xl
p-5
" >


<h2 className="
text-xl
text-white
font-bold
mb-4
" >

Add Product

</h2>



<input className="
w-full
bg-black/30
text-white
p-3
rounded-lg
mb-3
"
placeholder="Product name"
value={name}
onChange={e=>setName(e.target.value)}

/>



<select className="
w-full
bg-black/30
text-white
p-3
rounded-lg
mb-3
"
value={category}
onChange={e=>setCategory(e.target.value)}

>


<option>
Select Category
</option>


{categories.map(c=>(

<option key={c}>
{c}
</option>

))}


</select>




<input className="
w-full
bg-black/30
text-white
p-3
rounded-lg
mb-3
"
placeholder="Price"
value={price}
onChange={e=>setPrice(e.target.value)}

/>



<input className="
w-full
bg-black/30
text-white
p-3
rounded-lg
"
placeholder="Stock"
value={stock}
onChange={e=>setStock(e.target.value)}

/>




<button className="
mt-4
w-full
bg-purple-500/30
hover:bg-purple-500/50
text-white
py-3
rounded-lg
"

onClick={save}



>

Save Product

</button>


</div>

);

}